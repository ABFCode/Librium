import { useMutation, useQuery } from "convex/react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import { api } from "../../convex/_generated/api";
import { db } from "../lib/db";
import { useKeptTable, useLastAnswer } from "../lib/keep";
import { mergeStatuses } from "../lib/librarySync";
import { sendStatus } from "../lib/sendWaiting";
import type { ReadingStatus } from "../lib/status";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

// Local-first reading status with LWW sync — the batched, library-wide
// sibling of useProgressSync (same rules, own server version):
// - setStatus writes IndexedDB first (instant, offline-capable), marked dirty.
// - Dirty rows push with the last status version this device merged; stale
//   offline writes are rejected without comparing device clocks.
// - Pull ordering compares server clocks only: a remote value is adopted when
//   its updatedAt is newer than the last server state merged here
//   (syncedServerTime) — and never over an unpushed local edit.

type UseStatusSyncArgs = {
	canQuery: boolean;
};

export function useStatusSync({ canQuery }: UseStatusSyncArgs) {
	const syncDb = db;
	const updateStatus = useMutation(api.userBooks.updateStatus);
	const {
		signal: syncWakeSignal,
		retry: retrySync,
		settled: settleSync,
	} = useSyncWakeSignal();
	const remote = useQuery(api.userBooks.listByUser, canQuery ? {} : "skip");
	const shown = useLastAnswer("progress", remote);
	const local = useKeptTable("bookStatus");

	// Merge pass: adopt newer remote state into IndexedDB so it survives going
	// offline. userBooks.updatedAt also bumps on progress writes, so some
	// adoptions rewrite an unchanged status — harmless, and it keeps the exact
	// pull-ordering rule progress sync uses.
	//
	// Each batch rechecks all pending rows in one write transaction, and
	// passes serialize on a queue — a setStatus (dirty:1) landing mid-pass must
	// not be clobbered back to dirty:0 by a decision made from a stale snapshot.
	const mergeQueueRef = useRef<Promise<void>>(Promise.resolve());
	useEffect(() => {
		if (!remote || !local) {
			return;
		}
		const mergePass = () => mergeStatuses(syncDb, remote, local);
		mergeQueueRef.current = mergeQueueRef.current.then(mergePass).catch(() => {
			// IndexedDB unavailable — the in-memory view below still works.
		});
	}, [remote, local]);

	// Push pass: send dirty rows (fires on edit, on reconnect, and after a
	// stall abandonment via the queue's wake). Passes serialize on a
	// SyncPushQueue — a liveQuery emission landing mid-pass (e.g. bulk "Mark
	// as" writing row N while row 1 pushes) enqueues another pass instead of
	// being dropped; each pass re-reads dirty rows from Dexie. A rejection is
	// always a genuine foreign conflict (the server accepts same-device stale
	// bases), so adopting the echo is correct.
	const pushQueue = useSyncPushQueue(retrySync);
	useEffect(() => {
		void syncWakeSignal; // reconnect/backoff trigger; durable rows are re-read below
		if (!canQuery || !local?.some((row) => row.dirty)) {
			return;
		}
		const pushPass = async (heartbeat: () => boolean) => {
			const dirtyRows = await syncDb.bookStatus
				.where("dirty")
				.equals(1)
				.primaryKeys();
			for (const bookId of dirtyRows) {
				// An abandoned pass must not replay its stale snapshot against
				// the fresh generation's pushes.
				if (!heartbeat()) {
					return;
				}
				try {
					if (await sendStatus(syncDb, bookId, updateStatus)) {
						settleSync();
					}
				} catch (err) {
					// Offline or transient — retried on the next edit or reconnect.
					retrySync(err);
				}
			}
		};
		pushQueue.schedule(pushPass, "statuses");
	}, [
		canQuery,
		local,
		updateStatus,
		syncWakeSignal,
		retrySync,
		settleSync,
		pushQueue,
	]);

	// Effective explicit-status view: remote is authoritative except where an
	// unpushed local edit exists; offline, local rows are the source.
	const statusByBookId = useMemo(() => {
		const map = new Map<string, ReadingStatus | null>();
		if (shown) {
			for (const entry of shown) {
				map.set(entry.bookId, entry.status);
			}
		} else {
			for (const row of local ?? []) {
				map.set(row.bookId, row.status);
			}
		}
		for (const row of local ?? []) {
			if (row.dirty) {
				map.set(row.bookId, row.status);
			}
		}
		return map;
	}, [shown, local]);

	// The same query also changes on every progress update. Keep the menu
	// action stable while using the latest committed versions on click.
	const remoteVersions = useRef(new Map<string, number>());
	useLayoutEffect(() => {
		remoteVersions.current = new Map(
			remote?.map((entry) => [entry.bookId, entry.statusUpdatedAt]),
		);
	}, [remote]);
	const setStatuses = useCallback(
		async (bookIds: string[], status: ReadingStatus | null) => {
			const versions = remoteVersions.current;
			try {
				await syncDb.transaction("rw", syncDb.bookStatus, async () => {
					const existing = await syncDb.bookStatus.bulkGet(bookIds);
					await syncDb.bookStatus.bulkPut(
						bookIds.map((bookId, i) => ({
							bookId,
							status,
							editedAt: Math.max(Date.now(), (existing[i]?.editedAt ?? 0) + 1),
							dirty: 1 as const,
							// Missing bases bypass stale-write rejection. Use a concrete floor.
							syncedServerTime:
								existing[i]?.syncedServerTime ?? versions.get(bookId) ?? 0,
						})),
					);
				});
			} catch {
				// IndexedDB unavailable — nothing durable to write.
			}
		},
		[],
	);
	const setStatus = useCallback(
		(bookId: string, status: ReadingStatus | null) =>
			setStatuses([bookId], status),
		[setStatuses],
	);
	return {
		remoteEntries: remote,
		progressEntries: shown,
		statusByBookId,
		setStatus,
		setStatuses,
	};
}
