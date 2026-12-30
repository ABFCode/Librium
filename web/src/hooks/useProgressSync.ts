import { useMutation, useQuery } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { AUTH_GRACE_MS } from "../lib/connection";
import { db, type LocalProgress } from "../lib/db";
import { sendPlace } from "../lib/sendWaiting";
import { getSyncDeviceInfo } from "../lib/syncDevice";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

// Local-first reading progress with LWW sync (ROADMAP Phase 4).
//
// Rules (see ROADMAP.md "Sync design"):
// - Every edit is written to IndexedDB first (instant, offline-capable) and
//   marked dirty.
// - Dirty records push with the last server version this device merged. The
//   server rejects a write based on older state, without consulting clocks.
// - Pull ordering never compares device clocks against the server clock: a
//   remote record is adopted only if its server updatedAt is newer than the
//   last server state this device merged (syncedServerTime) — and never over
//   unpushed local edits.

export type EffectiveProgress = {
	sectionIndex: number;
	blockIndex: number;
	blockOffset: number;
	sectionFraction: number;
	bookFraction?: number;
	source: "local" | "remote";
};

type UseProgressSyncArgs = {
	bookId: string;
	canQuery: boolean;
	// What is on this device, if someone has looked already.
	initial?: LocalProgress | null;
};

export function useProgressSync({
	bookId,
	canQuery,
	initial,
}: UseProgressSyncArgs) {
	// Pin this hook to the account database it mounted with. The exported `db`
	// binding changes on account switch; an old in-flight response must never
	// acknowledge or merge into the next account's database.
	const syncDb = db;
	const updateProgress = useMutation(api.userBooks.updateProgress);
	const {
		signal: syncWakeSignal,
		retry: retrySync,
		settled: settleSync,
	} = useSyncWakeSignal();
	const remote = useQuery(
		api.userBooks.getUserBook,
		canQuery ? { bookId: bookId as never } : "skip",
	);
	// undefined = still loading; null = no local record.
	const local = useLiveQuery(
		async () =>
			((await syncDb.progress.get(bookId)) ?? null) as LocalProgress | null,
		[bookId],
		initial,
	);

	const remoteRecord: LocalProgress | null = useMemo(() => {
		// Import creates a shelf entry at section zero before anybody reads.
		// If it arrives during the first scroll it must not move the reader
		// back to the top while that scroll is being saved locally.
		if (!remote) return null;
		const version =
			remote.progressUpdatedAt ??
			(remote.progressEditedAt !== undefined ? remote.updatedAt : undefined);
		if (version === undefined) return null;
		return {
			bookId,
			sectionIndex: remote.lastSectionIndex ?? 0,
			blockIndex: remote.lastBlockIndex ?? 0,
			blockOffset: remote.lastBlockOffset ?? 0,
			sectionFraction: remote.lastSectionFraction ?? 0,
			bookFraction: remote.lastBookFraction,
			editedAt: version,
			dirty: 0,
			syncedServerTime: version,
		};
	}, [remote, bookId]);

	// A book opens at the place this device knows, before the server has said whether
	// another device is further. What is read here in the meantime gives way to that,
	// as it would on the server. Later, whoever reads is left where they are.
	const openedAt = useRef(Date.now());
	const [isPatient, setIsPatient] = useState(() => navigator.onLine);
	useEffect(() => {
		const timer = window.setTimeout(() => setIsPatient(false), AUTH_GRACE_MS);
		return () => window.clearTimeout(timer);
	}, []);
	const hasAnswer = canQuery && remote !== undefined;
	const isAsking = isPatient && !hasAnswer;
	const isOvertaken =
		isPatient &&
		local?.dirty === 1 &&
		local.editedAt >= openedAt.current &&
		remoteRecord !== null &&
		remoteRecord.syncedServerTime > local.syncedServerTime &&
		remote?.progressDeviceId !== getSyncDeviceInfo().id;

	// Once there is a place on the page, it isn't taken away to ask for another.
	const hasGiven = useRef(false);

	// The merged view the reader should restore from. Computed in memory so the
	// reader never waits on an IndexedDB round-trip after a remote merge.
	const effectiveProgress: EffectiveProgress | null | undefined =
		useMemo(() => {
			if (local === undefined) {
				return undefined;
			}
			if (
				initial === undefined &&
				canQuery &&
				remote === undefined &&
				!hasGiven.current
			) {
				// With no downloaded chapter to show yet, wait for the server.
				// A loader snapshot (including a known empty place) can be shown
				// immediately. isAsking still holds back pushes while we reconcile.
				return undefined;
			}
			let pick: "local" | "remote" | null;
			if (!local) {
				pick = remoteRecord ? "remote" : null;
			} else if (local.dirty && !isOvertaken) {
				pick = "local";
			} else if (
				remoteRecord &&
				remoteRecord.syncedServerTime > local.syncedServerTime
			) {
				pick = "remote";
			} else {
				pick = "local";
			}
			if (pick === null) {
				return null;
			}
			const rec = pick === "remote" ? remoteRecord : local;
			if (!rec) {
				return null;
			}
			return {
				sectionIndex: rec.sectionIndex,
				blockIndex: rec.blockIndex,
				blockOffset: rec.blockOffset,
				sectionFraction: rec.sectionFraction ?? 0,
				bookFraction: rec.bookFraction,
				source: pick,
			};
		}, [local, remoteRecord, remote, canQuery, isOvertaken, initial]);
	useEffect(() => {
		hasGiven.current ||= Boolean(effectiveProgress);
	}, [effectiveProgress]);

	// Persist adopted remote state so it survives going offline.
	useEffect(() => {
		if (!remoteRecord || local === undefined) {
			return;
		}
		if (
			local &&
			((local.dirty && !isOvertaken) ||
				remoteRecord.syncedServerTime <= local.syncedServerTime)
		) {
			return;
		}
		void syncDb
			.transaction("rw", syncDb.progress, async () => {
				const live = await syncDb.progress.get(bookId);
				if (
					(live?.dirty && !isOvertaken) ||
					(live && remoteRecord.syncedServerTime <= live.syncedServerTime)
				) {
					return;
				}
				await syncDb.progress.put(remoteRecord);
			})
			.catch(() => {});
	}, [remoteRecord, local, bookId, isOvertaken]);

	// Push dirty local edits to the server (fires on edit, on reconnect, and
	// after a stall abandonment via the queue's wake). An abandoned push that
	// applied unacknowledged is resolved server-side (same-device stale-base
	// acceptance — see SyncPushQueue), so a rejection here always means a
	// genuine foreign conflict and adopting the echo is correct.
	const pushQueue = useSyncPushQueue(retrySync);
	useEffect(() => {
		void syncWakeSignal; // reconnect/backoff trigger; durable row is re-read below
		if (!canQuery || !local?.dirty || isAsking || isOvertaken) {
			return;
		}
		const pushPass = async () => {
			try {
				if (await sendPlace(syncDb, bookId, updateProgress)) {
					settleSync();
				}
			} catch (err) {
				// Offline or transient — retried on the next edit or reconnect.
				retrySync(err);
			}
		};
		pushQueue.schedule(pushPass);
	}, [
		canQuery,
		isAsking,
		isOvertaken,
		local,
		bookId,
		updateProgress,
		syncWakeSignal,
		retrySync,
		settleSync,
		pushQueue,
	]);

	// How much of the text was read, when that was worked out after the place had
	// gone out. The server takes it for exactly this place and nothing else.
	const sendShare = useMutation(api.userBooks.setBookFraction);
	const version = remoteRecord?.syncedServerTime ?? 0;
	const share =
		remote &&
		remote.lastBookFraction === undefined &&
		local?.dirty === 0 &&
		local.syncedServerTime === version
			? local.bookFraction
			: undefined;
	useEffect(() => {
		if (canQuery && share !== undefined) {
			void sendShare({
				bookId: bookId as never,
				lastBookFraction: share,
				serverTime: version,
			}).catch(() => {
				// The library tries again.
			});
		}
	}, [canQuery, share, version, bookId, sendShare]);

	const saveProgress = useCallback(
		async (args: {
			sectionIndex: number;
			blockIndex: number;
			blockOffset: number;
			sectionFraction?: number;
			bookFraction?: number;
		}) => {
			try {
				// In one go: a newer place that comes in between must not be put back.
				await syncDb.transaction("rw", syncDb.progress, async () => {
					const existing = await syncDb.progress.get(bookId);
					const sectionFraction = args.sectionFraction ?? 0;
					if (
						existing &&
						existing.syncedServerTime > 0 &&
						existing.sectionIndex === args.sectionIndex &&
						existing.blockIndex === args.blockIndex &&
						existing.blockOffset === args.blockOffset &&
						(existing.sectionFraction ?? 0) === sectionFraction
					) {
						return;
					}
					await syncDb.progress.put({
						bookId,
						sectionIndex: args.sectionIndex,
						blockIndex: args.blockIndex,
						blockOffset: args.blockOffset,
						sectionFraction,
						bookFraction: args.bookFraction,
						editedAt: Math.max(Date.now(), (existing?.editedAt ?? 0) + 1),
						dirty: 1,
						syncedServerTime: existing?.syncedServerTime ?? 0,
					});
				});
			} catch {
				// IndexedDB unavailable — nothing durable to write.
			}
		},
		[bookId],
	);

	return {
		effectiveProgress,
		saveProgress,
		// Whether the server has said which place it knows, if any.
		hasAnswer,
		// Whether that is still waited for.
		isAsking,
	};
}
