import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useMemo } from "react";
import { api } from "../../convex/_generated/api";
import { db, type LocalCollection } from "../lib/db";
import { useKeptTable } from "../lib/keep";
import { addCollectionBooks } from "../lib/librarySync";
import { mergeCollections, mergeMemberships } from "../lib/mergeRows";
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
		void mergeCollections(syncDb, remoteCollections, localCollections).catch(
			() => {
				// Retried on the next merge.
			},
		);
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
		void mergeMemberships(
			syncDb,
			remoteMemberships,
			localMemberships,
			localCollections,
		).catch(() => {
			// Retried on the next merge.
		});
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
				await syncDb.collections.where("dirty").equals(1).primaryKeys(),
				(clientKey) =>
					sendShelf(syncDb, clientKey, {
						create: createRemote,
						rename: renameRemote,
						remove: deleteRemote,
					}),
			);
			await each(
				await syncDb.collectionBooks.where("dirty").equals(1).primaryKeys(),
				(clientKey) =>
					sendShelfBook(syncDb, clientKey, {
						add: addRemote,
						remove: removeRemote,
					}),
			);
		};
		pushQueue.schedule(pushPass, "collections");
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
				await addCollectionBooks(syncDb, collectionKey, bookIds);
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
						if (row.deletedAt || !targets.has(row.bookId)) return false;
						const now = Math.max(
							Date.now(),
							(row.editedAt ?? row.createdAt) + 1,
						);
						row.editedAt = now;
						row.deletedAt = now;
						row.dirty = 1;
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
