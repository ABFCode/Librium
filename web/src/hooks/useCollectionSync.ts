import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useMemo } from "react";
import { api } from "../../convex/_generated/api";
import { db, type LocalCollection, type LocalCollectionBook } from "../lib/db";
import { useKeptTable } from "../lib/keep";
import { sendShelf, sendShelfBook } from "../lib/sendWaiting";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

// Local-first collections + memberships with tombstone sync — two instances
// of the bookmark pattern, plus one ordering rule of their own:
//
// Memberships reference their collection by *client* key, so books can be
// added to a collection that was created offline and has no Convex id yet.
// The push pass therefore sends dirty collections first and skips any
// membership whose collection still lacks a convexId — the collection's
// create backfills it (same run or a later one), and the membership goes on
// the next pass.
//
// Two-device walkthrough: device A offline-creates collection C and adds 3
// books. On reconnect, A pushes C (idempotent on clientKey), records C's
// convexId, then pushes the memberships against it. Device B's merge adopts
// C by clientKey and resolves the memberships' collectionId back to C's
// clientKey. If B had deleted C meanwhile, the server add returns null
// (tombstoned collection) and A drops the membership.
//
// The merges write only what changes something: each write wakes them again, in
// every tab.

type UseCollectionSyncArgs = {
	canQuery: boolean;
};

export function useCollectionSync({ canQuery }: UseCollectionSyncArgs) {
	const syncDb = db;
	const createRemote = useMutation(api.collections.createCollection);
	const renameRemote = useMutation(api.collections.renameCollection);
	const deleteRemote = useMutation(api.collections.deleteCollection);
	const addRemote = useMutation(api.collections.addBookMembership);
	const removeRemote = useMutation(api.collections.removeBookMembership);
	const {
		signal: syncWakeSignal,
		retry: retrySync,
		settled: settleSync,
	} = useSyncWakeSignal();

	const remoteCollections = useQuery(
		api.collections.listByUser,
		canQuery ? {} : "skip",
	);
	const remoteMemberships = useQuery(
		api.collections.listMembershipsByUser,
		canQuery ? {} : "skip",
	);
	const localCollections = useKeptTable("collections");
	const localMemberships = useKeptTable("collectionBooks");

	// ── Merge: collections ───────────────────────────────────────────────────
	useEffect(() => {
		if (!remoteCollections || localCollections === undefined) {
			return;
		}
		void (async () => {
			const byConvexId = new Map(
				localCollections.flatMap((l) =>
					l.convexId ? [[l.convexId, l] as const] : [],
				),
			);
			const byClientKey = new Map(
				localCollections.map((l) => [l.clientKey, l]),
			);
			for (const r of remoteCollections) {
				const local =
					byConvexId.get(r._id as string) ?? byClientKey.get(r.clientKey);
				try {
					if (r.deletedAt) {
						// Deleted on the server, and its books with it. The row stays
						// here as deleted: another tab that hasn't heard of it would
						// bring back a missing one.
						if (local && (!local.deletedAt || local.dirty)) {
							await syncDb.collections.update(local.clientKey, {
								deletedAt: r.deletedAt,
								dirty: 0,
								convexId: r._id as string,
							});
						}
						continue;
					}
					if (!local) {
						// Fails if another tab was faster, and may have changed it since.
						await syncDb.collections.add({
							clientKey: r.clientKey,
							name: r.name,
							createdAt: r.createdAt,
							nameEditedAt: r.nameEditedAt ?? 0,
							syncedServerTime: r.nameUpdatedAt ?? r.updatedAt,
							dirty: 0,
							convexId: r._id as string,
						});
						continue;
					}
					if (!local.convexId) {
						// Our create landed — record the id. A rename made since it was
						// sent is based on what it was created with, not on names that
						// others gave it. Without one, the server's name is the newest.
						await syncDb.collections
							.where("clientKey")
							.equals(local.clientKey)
							.modify((row) => {
								if (row.convexId) {
									return;
								}
								const isRenamed =
									row.nameEditedAt > (row.createSent || row.createdAt);
								row.convexId = r._id as string;
								row.syncedServerTime = isRenamed
									? (r.createdServerTime ?? 0)
									: (r.nameUpdatedAt ?? r.updatedAt);
								if (!isRenamed && !row.deletedAt) {
									row.name = r.name;
									row.dirty = 0;
								}
							});
						continue;
					}
					const remoteNameUpdatedAt = r.nameUpdatedAt ?? r.updatedAt;
					if (
						!local.dirty &&
						remoteNameUpdatedAt > (local.syncedServerTime ?? 0)
					) {
						// Rename made elsewhere; adopt it — but re-check the live row so a
						// local rename that raced in after the snapshot (LWW: newer) wins.
						const remoteName = r.name;
						const remoteNameEditedAt = r.nameEditedAt ?? 0;
						await syncDb.collections
							.where("clientKey")
							.equals(local.clientKey)
							.modify((row) => {
								if (
									row.dirty ||
									remoteNameUpdatedAt <= (row.syncedServerTime ?? 0)
								) {
									return;
								}
								row.name = remoteName;
								row.nameEditedAt = remoteNameEditedAt;
								row.syncedServerTime = remoteNameUpdatedAt;
							});
					}
				} catch {
					// IndexedDB hiccup — retried on the next merge.
				}
			}
		})();
	}, [remoteCollections, localCollections]);

	// ── Merge: memberships ───────────────────────────────────────────────────
	useEffect(() => {
		if (
			!remoteMemberships ||
			localMemberships === undefined ||
			localCollections === undefined
		) {
			return;
		}
		void (async () => {
			const collectionKeyByConvexId = new Map(
				localCollections.flatMap((c) =>
					c.convexId ? [[c.convexId, c.clientKey] as const] : [],
				),
			);
			const byConvexId = new Map<string, LocalCollectionBook>();
			const changedAt = (l: LocalCollectionBook) =>
				l.dirty ? (l.editedAt ?? l.createdAt) : 0;
			for (const l of localMemberships) {
				if (!l.convexId) {
					continue;
				}
				const twin = byConvexId.get(l.convexId);
				const keeps = twin && changedAt(twin) >= changedAt(l) ? twin : l;
				byConvexId.set(l.convexId, keeps);
				if (twin) {
					// Put there by two devices at once, and kept twice by an earlier
					// version. Only one of them would hear of a removal.
					await syncDb.collectionBooks
						.delete((keeps === l ? twin : l).clientKey)
						.catch(() => {});
				}
			}
			const byClientKey = new Map(
				localMemberships.map((l) => [l.clientKey, l]),
			);
			// Not acknowledged yet. The server has one row for a book on a shelf, by
			// whoever was first, and that is this one as well.
			const byPlace = new Map(
				localMemberships.flatMap((l) =>
					l.convexId ? [] : [[`${l.collectionKey} ${l.bookId}`, l] as const],
				),
			);
			for (const r of remoteMemberships) {
				const collectionKey = collectionKeyByConvexId.get(
					r.collectionId as string,
				);
				const local =
					byConvexId.get(r._id as string) ??
					byClientKey.get(r.clientKey) ??
					byPlace.get(`${collectionKey} ${r.bookId}`);
				try {
					if (r.deletedAt) {
						if (!local) {
							if (collectionKey) {
								await syncDb.collectionBooks.add({
									clientKey: r.clientKey,
									collectionKey,
									bookId: r.bookId as string,
									createdAt: r.createdAt,
									editedAt: r.updatedAt,
									syncedServerTime: r.updatedAt,
									deletedAt: r.deletedAt,
									dirty: 0,
									convexId: r._id as string,
								});
							}
						} else if (
							!local.dirty &&
							r.updatedAt > (local.syncedServerTime ?? 0)
						) {
							await syncDb.collectionBooks
								.where("clientKey")
								.equals(local.clientKey)
								.modify((row) => {
									if (row.dirty || r.updatedAt <= (row.syncedServerTime ?? 0)) {
										return;
									}
									row.convexId = r._id as string;
									row.syncedServerTime = r.updatedAt;
									row.editedAt = r.updatedAt;
									row.deletedAt = r.deletedAt;
									row.dirty = 0;
								});
						}
						continue;
					}
					if (!local) {
						if (!collectionKey) {
							// The collection row hasn't merged yet — next pass catches it.
							continue;
						}
						await syncDb.collectionBooks.add({
							clientKey: r.clientKey,
							collectionKey,
							bookId: r.bookId as string,
							createdAt: r.createdAt,
							editedAt: r.updatedAt,
							syncedServerTime: r.updatedAt,
							dirty: 0,
							convexId: r._id as string,
						});
						continue;
					}
					if (!local.convexId) {
						// Re-read the live row: a remove committed after the snapshot
						// sets deletedAt+dirty and must survive to be pushed.
						await syncDb.collectionBooks
							.where("clientKey")
							.equals(local.clientKey)
							.modify((row) => {
								if (row.convexId) {
									return;
								}
								row.convexId = r._id as string;
								row.syncedServerTime = Math.max(
									row.syncedServerTime ?? 0,
									r.updatedAt,
								);
								if (
									!row.deletedAt &&
									(row.editedAt ?? row.createdAt) <=
										(local.editedAt ?? local.createdAt)
								) {
									row.dirty = 0;
								}
							});
					} else if (
						!local.dirty &&
						r.updatedAt > (local.syncedServerTime ?? 0)
					) {
						await syncDb.collectionBooks
							.where("clientKey")
							.equals(local.clientKey)
							.modify((row) => {
								if (row.dirty || r.updatedAt <= (row.syncedServerTime ?? 0)) {
									return;
								}
								row.deletedAt = undefined;
								row.editedAt = r.updatedAt;
								row.syncedServerTime = r.updatedAt;
								row.dirty = 0;
							});
					}
				} catch {
					// Retried on the next merge.
				}
			}
		})();
	}, [remoteMemberships, localMemberships, localCollections]);

	// ── Push (collections first, then memberships) ───────────────────────────
	// Passes serialize on a SyncPushQueue: a liveQuery emission landing while a
	// pass is in flight enqueues another pass instead of being dropped (a
	// dropped emission would strand dirty rows until the next unrelated edit).
	// Each pass re-reads dirty rows from Dexie so it always sees fresh state,
	// and the queue abandons a pass wedged on a never-settling mutation. A
	// rejection is always a genuine foreign conflict (the server accepts
	// same-device stale bases), so adopting the echo is correct.
	const pushQueue = useSyncPushQueue(retrySync);
	useEffect(() => {
		void syncWakeSignal; // reconnect/backoff trigger; durable rows are re-read below
		if (
			!canQuery ||
			localCollections === undefined ||
			localMemberships === undefined
		) {
			return;
		}
		const hasDirty =
			localCollections.some((l) => l.dirty) ||
			localMemberships.some((l) => l.dirty);
		if (!hasDirty) {
			return;
		}
		const pushPass = async (heartbeat: () => boolean) => {
			const each = async (
				keys: string[],
				send: (clientKey: string) => Promise<boolean>,
			) => {
				for (const clientKey of keys) {
					// An abandoned pass must not replay its stale snapshot against
					// the fresh generation's pushes.
					if (!heartbeat()) {
						return;
					}
					try {
						if (await send(clientKey)) {
							settleSync();
						}
					} catch (err) {
						// Offline or transient — retried on the next change/reconnect.
						retrySync(err);
					}
				}
			};
			await each(
				await syncDb.collections.filter((l) => l.dirty === 1).primaryKeys(),
				(clientKey) =>
					sendShelf(syncDb, clientKey, {
						create: createRemote,
						rename: renameRemote,
						remove: deleteRemote,
					}),
			);
			await each(
				await syncDb.collectionBooks.filter((l) => l.dirty === 1).primaryKeys(),
				(clientKey) =>
					sendShelfBook(syncDb, clientKey, {
						add: addRemote,
						remove: removeRemote,
					}),
			);
		};
		pushQueue.schedule(pushPass);
	}, [
		canQuery,
		localCollections,
		localMemberships,
		createRemote,
		renameRemote,
		deleteRemote,
		addRemote,
		removeRemote,
		syncWakeSignal,
		retrySync,
		settleSync,
		pushQueue,
	]);

	// ── UI views ─────────────────────────────────────────────────────────────

	const collections: LocalCollection[] | undefined = useMemo(() => {
		if (localCollections === undefined) {
			return undefined;
		}
		return localCollections
			.filter((c) => !c.deletedAt)
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [localCollections]);

	const membershipsByBook = useMemo(() => {
		const map = new Map<string, Set<string>>();
		const live = new Set(collections?.map(({ clientKey }) => clientKey));
		for (const m of localMemberships ?? []) {
			if (m.deletedAt || !live.has(m.collectionKey)) {
				continue;
			}
			let set = map.get(m.bookId);
			if (!set) {
				set = new Set();
				map.set(m.bookId, set);
			}
			set.add(m.collectionKey);
		}
		return map;
	}, [localMemberships, collections]);

	const createCollection = useCallback(async (name: string) => {
		const clientKey = crypto.randomUUID();
		const now = Date.now();
		try {
			await syncDb.collections.put({
				clientKey,
				name: name.trim(),
				createdAt: now,
				nameEditedAt: now,
				syncedServerTime: 0,
				dirty: 1,
				createSent: 0,
			});
		} catch {
			// IndexedDB unavailable — nothing durable to write.
		}
		return clientKey;
	}, []);

	const renameCollection = useCallback(
		async (clientKey: string, name: string) => {
			try {
				await syncDb.collections
					.where("clientKey")
					.equals(clientKey)
					.modify((row) => {
						row.name = name.trim();
						row.nameEditedAt = Math.max(Date.now(), row.nameEditedAt + 1);
						row.dirty = 1;
					});
			} catch {
				// IndexedDB unavailable.
			}
		},
		[],
	);

	const deleteCollection = useCallback(async (clientKey: string) => {
		const now = Date.now();
		try {
			await syncDb.collections.update(clientKey, {
				deletedAt: now,
				dirty: 1,
			});
			// Tombstone the memberships too so the UI empties immediately; the
			// server cascade (and merge settling for offline-only rows) finishes
			// the job.
			await syncDb.collectionBooks
				.where("collectionKey")
				.equals(clientKey)
				.modify((row) => {
					row.deletedAt = now;
					row.dirty = 1;
				});
		} catch {
			// IndexedDB unavailable.
		}
	}, []);

	const addBooks = useCallback(
		async (collectionKey: string, bookIds: string[]) => {
			try {
				const existing = await syncDb.collectionBooks
					.where("collectionKey")
					.equals(collectionKey)
					.toArray();
				const live = new Set(
					existing.filter((m) => !m.deletedAt).map((m) => m.bookId),
				);
				const now = Date.now();
				for (const bookId of bookIds) {
					if (live.has(bookId)) {
						continue;
					}
					const tombstone = existing.find(
						(row) => row.bookId === bookId && row.deletedAt,
					);
					if (tombstone) {
						await syncDb.collectionBooks.update(tombstone.clientKey, {
							deletedAt: undefined,
							editedAt: Math.max(
								now,
								(tombstone.editedAt ?? tombstone.createdAt) + 1,
							),
							dirty: 1,
						});
						continue;
					}
					// Always a fresh clientKey: resurrecting a tombstoned key is unsafe
					// (the server may already hold its tombstone).
					await syncDb.collectionBooks.put({
						clientKey: crypto.randomUUID(),
						collectionKey,
						bookId,
						createdAt: now,
						editedAt: now,
						syncedServerTime: 0,
						dirty: 1,
						createSent: 0,
					});
				}
			} catch {
				// IndexedDB unavailable.
			}
		},
		[],
	);

	const removeBooks = useCallback(
		async (collectionKey: string, bookIds: string[]) => {
			try {
				const targets = new Set(bookIds);
				await syncDb.collectionBooks
					.where("collectionKey")
					.equals(collectionKey)
					.modify((row) => {
						if (!row.deletedAt && targets.has(row.bookId)) {
							const now = Math.max(
								Date.now(),
								(row.editedAt ?? row.createdAt) + 1,
							);
							row.editedAt = now;
							row.deletedAt = now;
							row.dirty = 1;
						}
					});
			} catch {
				// IndexedDB unavailable.
			}
		},
		[],
	);

	return {
		collections,
		membershipsByBook,
		createCollection,
		renameCollection,
		deleteCollection,
		addBooks,
		removeBooks,
	};
}
