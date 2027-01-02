import { useMutation, useQuery } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useMemo } from "react";
import { api } from "../../convex/_generated/api";
import { db } from "../lib/db";
import { mergeBookmarks } from "../lib/mergeRows";
import { keepHere, makeMarker, numbersHere } from "../lib/places";
import { sendBookmark } from "../lib/sendWaiting";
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
// - Merge adopts remote rows (matching by convexId, then clientKey) and applies
//   remote tombstones. It writes only what changes something: each write wakes it
//   again, in every tab. A bookmark leaves the server only with its whole book.

type UseBookmarkSyncArgs = {
	bookId: string;
	canQuery: boolean;
	// The text that the places given here count in.
	text?: { edition?: string } | null;
};

export function useBookmarkSync({
	bookId,
	canQuery,
	text = null,
}: UseBookmarkSyncArgs) {
	const syncDb = db;
	const create = useMutation(api.bookmarks.createBookmark);
	const rename = useMutation(api.bookmarks.renameBookmark);
	const remove = useMutation(api.bookmarks.deleteBookmark);
	const {
		signal: syncWakeSignal,
		retry: retrySync,
		settled: settleSync,
	} = useSyncWakeSignal();
	const remote = useQuery(
		api.bookmarks.listByUserBook,
		canQuery ? { bookId: bookId as never, knowsEditions: true } : "skip",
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
		const here = new Map(
			localAll.flatMap((row) => [
				[row.clientKey, row],
				[row.convexId, row],
			]),
		);
		// A place never changes, so only new ones may have to be looked up in this text,
		// and those that are here without their words.
		const news = remote.filter((row) => {
			const known = here.get(row._id) ?? here.get(row.clientKey ?? "");
			return !row.deletedAt && (!known || (!known.mark && row.mark));
		});
		const merge = (found: typeof news) => {
			const byId = new Map(found.map((row) => [row._id, row]));
			return mergeBookmarks(
				syncDb,
				remote.map((row) => byId.get(row._id) ?? row),
				localAll,
				bookId,
			);
		};
		const merged =
			news.length === 0
				? merge(news)
				: keepHere(
						syncDb,
						bookId,
						syncDb.bookmarks,
						() => numbersHere(syncDb, bookId, news),
						merge,
					);
		void merged.catch(() => {
			// Retried on the next merge.
		});
	}, [remote, localAll, bookId]);

	// Push dirty rows (fires on edit and on reconnect). SyncPushQueue
	// serializes passes and abandons one wedged on a never-settling mutation.
	// Creates are idempotent (clientKey) and deletes are tombstones, both safe
	// under duplicate delivery. A rename sent twice is accepted twice, because
	// the server knows this device wrote the label it would replace.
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
				.where("[bookId+dirty]")
				.equals([bookId, 1])
				.primaryKeys();
			for (const clientKey of freshDirty) {
				// An abandoned pass must not replay its stale snapshot against
				// the fresh generation's pushes.
				if (!heartbeat()) {
					return;
				}
				try {
					if (
						await sendBookmark(syncDb, clientKey, { create, rename, remove })
					) {
						settleSync();
					}
				} catch (err) {
					// Offline or transient — retried on the next change/reconnect.
					retrySync(err);
				}
			}
		};
		pushQueue.schedule(pushPass, bookId);
	}, [
		canQuery,
		localAll,
		bookId,
		create,
		rename,
		remove,
		syncWakeSignal,
		retrySync,
		settleSync,
		pushQueue,
	]);

	const markerOf = useMemo(() => makeMarker(syncDb, bookId), [bookId]);
	const createBookmark = useCallback(
		async (args: {
			sectionIndex: number;
			blockIndex: number;
			offset: number;
			label?: string;
		}) => {
			const clientKey = crypto.randomUUID();
			try {
				const mark = await markerOf(args, text?.edition);
				if (mark === null) {
					// The book was updated at this moment. Its new text is about to show.
					return null;
				}
				return await syncDb.transaction(
					"rw",
					syncDb.books,
					syncDb.bookmarks,
					async () => {
						const book = await syncDb.books.get(bookId);
						if (mark && book?.edition !== mark.edition) {
							return null;
						}
						await syncDb.bookmarks.put({
							clientKey,
							bookId,
							sectionIndex: args.sectionIndex,
							blockIndex: args.blockIndex,
							offset: args.offset,
							mark,
							label: args.label,
							createdAt: Date.now(),
							dirty: 1,
						});
						return clientKey;
					},
				);
			} catch {
				// IndexedDB unavailable — nothing durable to write.
				return null;
			}
		},
		[bookId, markerOf, text?.edition],
	);

	const renameBookmark = useCallback(
		async (clientKey: string, label: string | undefined) => {
			try {
				const changed = await syncDb.bookmarks
					.where("clientKey")
					.equals(clientKey)
					.filter((row) => !row.deletedAt)
					.modify((row) => {
						row.label = label;
						row.renameKey = crypto.randomUUID();
						row.renamedAt = Math.max(Date.now(), (row.renamedAt ?? 0) + 1);
						row.dirty = 1;
					});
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
