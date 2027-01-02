import { useMutation, useQuery } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { AUTH_GRACE_MS } from "../lib/connection";
import { db, type LocalProgress } from "../lib/db";
import {
	isNewerPlace,
	keepHere,
	makeMarker,
	placeFrom,
	progressHere,
	settleProgress,
} from "../lib/places";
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
	// What it counts in.
	edition?: string;
	source: "local" | "remote";
};

type UseProgressSyncArgs = {
	bookId: string;
	canQuery: boolean;
	// What is on this device, if someone has looked already.
	initial?: LocalProgress | null;
	// The text that the places given here count in. Null without one.
	text?: { edition?: string } | null;
};

export function useProgressSync({
	bookId,
	canQuery,
	initial,
	text = null,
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
		canQuery ? { bookId: bookId as never, knowsEditions: true } : "skip",
	);
	// undefined = still loading; null = no local record.
	const local = useLiveQuery(
		async () =>
			((await syncDb.progress.get(bookId)) ?? null) as LocalProgress | null,
		[bookId],
		initial,
	);

	const sentRecord = useMemo(
		() => (remote ? placeFrom(bookId, remote) : null),
		[remote, bookId],
	);

	// It can count in another edition than the text that is here, as when the book was
	// updated on another device. Then it is looked up by its words first.
	const isOther = Boolean(
		text && sentRecord && sentRecord.mark?.edition !== text.edition,
	);
	const [found, setFound] = useState<{
		of: LocalProgress;
		record: LocalProgress;
	} | null>(null);
	useEffect(() => {
		if (!isOther || !sentRecord) {
			return;
		}
		let isGone = false;
		void progressHere(syncDb, sentRecord)
			.catch(() => sentRecord)
			.then((record) => {
				if (!isGone) {
					setFound({ of: sentRecord, record });
				}
			});
		return () => {
			isGone = true;
		};
	}, [isOther, sentRecord]);
	const isLooking = isOther && found?.of !== sentRecord;
	const remoteRecord = !isOther
		? sentRecord
		: isLooking
			? null
			: (found?.record ?? null);

	// A book opens at the place this device knows, before the server has said whether
	// another device is further. What is read here in the meantime gives way to that,
	// as it would on the server. Later, whoever reads is left where they are.
	const openedAt = useRef(Date.now());
	const [isPatient, setIsPatient] = useState(() => navigator.onLine);
	useEffect(() => {
		const timer = window.setTimeout(() => setIsPatient(false), AUTH_GRACE_MS);
		return () => window.clearTimeout(timer);
	}, []);
	const hasAnswer = canQuery && remote !== undefined && !isLooking;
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
				(remote === undefined || isLooking) &&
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
			} else if (remoteRecord && isNewerPlace(remoteRecord, local)) {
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
			if (text && rec.mark && rec.mark.edition !== text.edition) {
				// The book was updated, and its place with it. The page with the old text is
				// about to go, and nothing on it is at that place.
				return undefined;
			}
			return {
				sectionIndex: rec.sectionIndex,
				blockIndex: rec.blockIndex,
				blockOffset: rec.blockOffset,
				sectionFraction: rec.sectionFraction ?? 0,
				bookFraction: rec.bookFraction,
				edition: rec.mark?.edition,
				source: pick,
			};
		}, [
			local,
			remoteRecord,
			remote,
			isLooking,
			canQuery,
			isOvertaken,
			initial,
			text,
		]);
	useEffect(() => {
		hasGiven.current ||= Boolean(effectiveProgress);
	}, [effectiveProgress]);

	// Persist adopted remote state so it survives going offline.
	useEffect(() => {
		if (!remoteRecord || !sentRecord || local === undefined) {
			return;
		}
		if (
			local &&
			((local.dirty && !isOvertaken) || !isNewerPlace(remoteRecord, local))
		) {
			return;
		}
		void keepHere(
			syncDb,
			bookId,
			syncDb.progress,
			// As it was sent. Without words, one that was looked up already can't be told
			// from it. And the page can be older than the text that is here by now.
			() => progressHere(syncDb, sentRecord),
			async (record) => {
				const live = await syncDb.progress.get(bookId);
				if (
					!live ||
					((!live.dirty || isOvertaken) && isNewerPlace(record, live))
				) {
					await syncDb.progress.put(record);
				}
			},
		).catch(() => {});
	}, [remoteRecord, sentRecord, local, bookId, isOvertaken]);

	// It counts in another text than the one on the page. Most often the page is about
	// to go. If not, the place is looked up in this text, or it would never open.
	const isAstray = Boolean(
		text && local?.mark && local.mark.edition !== text.edition,
	);
	useEffect(() => {
		if (isAstray) {
			void settleProgress(syncDb, bookId).catch(() => {});
		}
	}, [isAstray, bookId]);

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
		!isOther &&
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

	const markerOf = useMemo(() => makeMarker(syncDb, bookId), [bookId]);
	const saveProgress = useCallback(
		async (args: {
			sectionIndex: number;
			blockIndex: number;
			blockOffset: number;
			sectionFraction?: number;
			bookFraction?: number;
		}) => {
			try {
				const mark = await markerOf(args, text?.edition);
				if (mark === null) {
					// The book was updated, and its place with it. This one is of the old text.
					return;
				}
				// In one go: a newer place that comes in between must not be put back.
				await syncDb.transaction(
					"rw",
					syncDb.progress,
					syncDb.books,
					async () => {
						const existing = await syncDb.progress.get(bookId);
						if (
							mark &&
							(await syncDb.books.get(bookId))?.edition !== mark.edition
						) {
							return;
						}
						const sectionFraction = args.sectionFraction ?? 0;
						if (
							existing &&
							existing.syncedServerTime > 0 &&
							(existing.mark || !mark) &&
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
							mark,
							editedAt: Math.max(Date.now(), (existing?.editedAt ?? 0) + 1),
							dirty: 1,
							syncedServerTime: existing?.syncedServerTime ?? 0,
						});
					},
				);
			} catch {
				// IndexedDB unavailable — nothing durable to write.
			}
		},
		[bookId, markerOf, text?.edition],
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
