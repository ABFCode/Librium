import { useMutation, useQuery } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useMemo } from "react";
import { api } from "../../convex/_generated/api";
import { db } from "../lib/db";
import { getSyncDeviceInfo } from "../lib/syncDevice";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

// Local-first bookmarks with tombstone sync (ROADMAP Phase 4).
//
// - Create/delete write to IndexedDB first (instant, offline-capable) and
//   mark the row dirty.
// - Dirty creates push via an idempotent mutation (clientKey), dirty deletes
//   push as server tombstones — so a delete on one device propagates instead
//   of being resurrected by another device's copy.
// - A rename changes the row in place and pushes against the label version it
//   was based on. The server's order decides between devices, never a clock.
// - Merge adopts remote rows (matching by convexId, then clientKey), applies
//   remote tombstones, and purges local rows whose server row disappeared.

type UseBookmarkSyncArgs = {
	bookId: string;
	canQuery: boolean;
};

export function useBookmarkSync({ bookId, canQuery }: UseBookmarkSyncArgs) {
	const syncDb = db;
	const createRemote = useMutation(api.bookmarks.createBookmark);
	const renameRemote = useMutation(api.bookmarks.renameBookmark);
	const deleteRemote = useMutation(api.bookmarks.deleteBookmark);
	const {
		signal: syncWakeSignal,
		retry: retrySync,
		settled: settleSync,
	} = useSyncWakeSignal();
	const remote = useQuery(
		api.bookmarks.listByUserBook,
		canQuery ? { bookId: bookId as never } : "skip",
	);
	const localAll = useLiveQuery(
		() => syncDb.bookmarks.where("bookId").equals(bookId).toArray(),
		[bookId],
	);

	// What the UI renders: live (non-tombstoned) rows, oldest first.
	const bookmarks = useMemo(() => {
		if (localAll === undefined) {
			return undefined;
		}
		return localAll
			.filter((b) => !b.deletedAt)
			.sort((a, b) => a.createdAt - b.createdAt);
	}, [localAll]);

	// Merge remote state into the local store.
	useEffect(() => {
		if (!remote || localAll === undefined) {
			return;
		}
		void (async () => {
			const byConvexId = new Map(
				localAll.flatMap((l) => (l.convexId ? [[l.convexId, l] as const] : [])),
			);
			const byClientKey = new Map(localAll.map((l) => [l.clientKey, l]));
			const remoteIds = new Set<string>();
			for (const r of remote) {
				remoteIds.add(r._id as string);
				const local =
					byConvexId.get(r._id as string) ??
					(r.clientKey ? byClientKey.get(r.clientKey) : undefined);
				try {
					if (r.deletedAt) {
						// Remote tombstone: drop any local copy (dirty deletes of the
						// same row are also settled — the server already deleted it).
						if (local) {
							await syncDb.bookmarks.delete(local.clientKey);
						}
						continue;
					}
					if (!local) {
						await syncDb.bookmarks.put({
							clientKey: r.clientKey ?? `remote:${r._id}`,
							bookId,
							sectionIndex: r.sectionIndex,
							blockIndex: r.blockIndex,
							offset: r.offset,
							label: r.label ?? undefined,
							createdAt: r.createdAt,
							dirty: 0,
							convexId: r._id as string,
							labelServerTime: r.labelUpdatedAt,
						});
						continue;
					}
					if (!local.convexId) {
						// Our offline create landed (matched by clientKey) — record the
						// id; keep dirty if a delete or rename is still pending for it.
						await syncDb.bookmarks
							.where("clientKey")
							.equals(local.clientKey)
							.modify((row) => {
								row.convexId = r._id as string;
								if (!row.deletedAt && !row.renameKey) {
									row.dirty = 0;
								}
							});
						continue;
					}
					const labelServerTime = r.labelUpdatedAt ?? 0;
					if (!local.dirty && labelServerTime > (local.labelServerTime ?? 0)) {
						// Renamed on another device. Checked again on the live row, for
						// a rename here since the snapshot. An older list than the label
						// we already have changes nothing.
						await syncDb.bookmarks
							.where("clientKey")
							.equals(local.clientKey)
							.modify((row) => {
								if (
									row.dirty ||
									labelServerTime <= (row.labelServerTime ?? 0)
								) {
									return;
								}
								row.label = r.label;
								row.labelServerTime = labelServerTime;
							});
					}
				} catch {
					// IndexedDB hiccup — retried on the next merge.
				}
			}
			// Local rows that reference a server row that no longer exists
			// (hard-deleted/compacted): purge. Rows without a convexId are pending
			// creates — unless they are tombstoned creates that never landed.
			// A create that was sent but not yet acknowledged is neither: this
			// server list may simply predate it. Dropping its tombstone here let
			// the bookmark come back once the create landed; the push pass
			// resolves it instead.
			for (const l of localAll) {
				try {
					if (l.convexId && !remoteIds.has(l.convexId)) {
						await syncDb.bookmarks.delete(l.clientKey);
					} else if (!l.convexId && l.deletedAt && !l.createSent) {
						const landed = remote.some((r) => r.clientKey === l.clientKey);
						if (!landed) {
							await syncDb.bookmarks.delete(l.clientKey);
						}
					}
				} catch {
					// Retried on the next merge.
				}
			}
		})();
	}, [remote, localAll, bookId]);

	// Push dirty rows (fires on edit and on reconnect). SyncPushQueue
	// serializes passes and abandons one wedged on a never-settling mutation.
	// Creates are idempotent (clientKey) and deletes are tombstones, both safe
	// under duplicate delivery. A rename sent twice is accepted twice, because
	// the server knows this device wrote the label it would replace.
	const syncDevice = useMemo(() => getSyncDeviceInfo(), []);
	const pushQueue = useSyncPushQueue(retrySync);
	useEffect(() => {
		void syncWakeSignal; // reconnect/backoff trigger; durable rows are re-read below
		if (!canQuery || !localAll) {
			return;
		}
		const dirty = localAll.filter((l) => l.dirty);
		if (dirty.length === 0) {
			return;
		}
		const pushPass = async (heartbeat: () => boolean) => {
			const freshDirty = await syncDb.bookmarks
				.filter((row) => row.dirty === 1)
				.toArray();
			for (const l of freshDirty) {
				// An abandoned pass must not replay its stale snapshot against
				// the fresh generation's pushes.
				if (!heartbeat()) {
					return;
				}
				try {
					if (l.deletedAt) {
						if (l.convexId) {
							await deleteRemote({ bookmarkId: l.convexId as never });
							// Keep the tombstone (now clean) until the merge observes the
							// server-side tombstone. Deleting the local row here opens a
							// resurrection window: a stale remote emission from before the
							// delete would match no local row and re-insert the dead
							// bookmark until the next emission purges it again.
							await syncDb.bookmarks
								.where("clientKey")
								.equals(l.clientKey)
								.modify((row) => {
									row.dirty = 0;
								});
							continue;
						}
						// No convexId and never sent: the merge pass drops it.
						if (!l.createSent) {
							continue;
						}
						// Sent but unacknowledged (response lost, or an abandoned
						// pass): resend the idempotent create below to learn the
						// server id; the tombstone stays dirty and the next pass
						// deletes it.
					}
					if (l.convexId) {
						const renamed = await renameRemote({
							bookmarkId: l.convexId as never,
							label: l.label,
							baseServerTime: l.labelServerTime ?? 0,
							deviceId: syncDevice.id,
						});
						await syncDb.bookmarks
							.where("clientKey")
							.equals(l.clientKey)
							.modify((row) => {
								if (renamed) {
									row.labelServerTime = Math.max(
										row.labelServerTime ?? 0,
										renamed.serverTime,
									);
								}
								// Deleted or renamed again meanwhile: the next pass sends it.
								if (row.deletedAt || row.renameKey !== l.renameKey) {
									return;
								}
								if (renamed && !renamed.accepted) {
									row.label = renamed.label;
								}
								row.renameKey = undefined;
								row.dirty = 0;
							});
						settleSync();
						continue;
					}
					if (!l.createSent) {
						await syncDb.bookmarks
							.where("clientKey")
							.equals(l.clientKey)
							.modify((row) => {
								row.createSent = 1;
								// The first send carries the label. A later one may find
								// the bookmark already there and leave its label alone.
								if (row.renameKey === l.renameKey) {
									row.renameKey = undefined;
								}
							});
					}
					const id = await createRemote({
						bookId: bookId as never,
						sectionIndex: l.sectionIndex,
						blockIndex: l.blockIndex,
						offset: l.offset,
						label: l.label,
						clientKey: l.clientKey,
						createdAt: l.createdAt,
					});
					await syncDb.bookmarks
						.where("clientKey")
						.equals(l.clientKey)
						.modify((row) => {
							row.convexId = id as unknown as string;
							// A delete or rename may have landed during createRemote. Keep
							// it dirty so the next queued pass sends it.
							if (!row.deletedAt && !row.renameKey) {
								row.dirty = 0;
							}
						});
					settleSync();
				} catch (err) {
					// Offline or transient — retried on the next change/reconnect.
					retrySync(err);
				}
			}
		};
		pushQueue.schedule(pushPass);
	}, [
		canQuery,
		localAll,
		bookId,
		createRemote,
		renameRemote,
		deleteRemote,
		syncDevice,
		syncWakeSignal,
		retrySync,
		settleSync,
		pushQueue,
	]);

	const createBookmark = useCallback(
		async (args: {
			sectionIndex: number;
			blockIndex: number;
			offset: number;
			label?: string;
		}) => {
			const clientKey = crypto.randomUUID();
			try {
				await syncDb.bookmarks.put({
					clientKey,
					bookId,
					sectionIndex: args.sectionIndex,
					blockIndex: args.blockIndex,
					offset: args.offset,
					label: args.label,
					createdAt: Date.now(),
					dirty: 1,
				});
				return clientKey;
			} catch {
				// IndexedDB unavailable — nothing durable to write.
				return null;
			}
		},
		[bookId],
	);

	const renameBookmark = useCallback(
		async (clientKey: string, label: string | undefined) => {
			try {
				const changed = await syncDb.bookmarks
					.where("clientKey")
					.equals(clientKey)
					.filter((row) => !row.deletedAt)
					.modify({ label, renameKey: crypto.randomUUID(), dirty: 1 });
				return changed > 0;
			} catch {
				// IndexedDB unavailable.
				return false;
			}
		},
		[],
	);

	const deleteBookmark = useCallback(async (clientKey: string) => {
		try {
			const row = await syncDb.bookmarks.get(clientKey);
			if (!row) {
				return false;
			}
			// Tombstone locally; the push effect propagates it. (Rows the server
			// never saw are settled by the merge pass.)
			await syncDb.bookmarks.update(clientKey, {
				deletedAt: Date.now(),
				dirty: 1,
			});
			return true;
		} catch {
			// IndexedDB unavailable.
			return false;
		}
	}, []);

	return { bookmarks, createBookmark, renameBookmark, deleteBookmark };
}
