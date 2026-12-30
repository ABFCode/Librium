import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef } from "react";
import { api } from "../../convex/_generated/api";
import { db } from "../lib/db";
import { useKeptTable } from "../lib/keep";
import {
	sendBookmark,
	sendHighlight,
	sendLook,
	sendPlace,
} from "../lib/sendWaiting";
import { getSyncDeviceInfo } from "../lib/syncDevice";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

type WaitingChangesArgs = {
	// What the server has. Undefined while that isn't known, and then nothing is
	// sent: a change to a deleted book would fail again and again.
	books: { _id: string }[] | undefined;
	entries: FunctionReturnType<typeof api.userBooks.listByUser> | undefined;
};

/**
 * Sends what the reader left behind when it was closed before the server knew it,
 * as after reading offline: places, bookmarks, highlights and how the reader looks. The reader
 * itself does so for the book that is open.
 */
export function useWaitingChanges({ books, entries }: WaitingChangesArgs) {
	const syncDb = db;
	const updateProgress = useMutation(api.userBooks.updateProgress);
	const setBookFraction = useMutation(api.userBooks.setBookFraction);
	const create = useMutation(api.bookmarks.createBookmark);
	const rename = useMutation(api.bookmarks.renameBookmark);
	const remove = useMutation(api.bookmarks.deleteBookmark);
	const saveLook = useMutation(api.userSettings.upsert);
	const { signal, retry, settled } = useSyncWakeSignal();
	const queue = useSyncPushQueue(retry);
	const places = useKeptTable("progress");
	const bookmarks = useLiveQuery(() =>
		syncDb.bookmarks.where("dirty").equals(1).toArray(),
	);
	const saveHighlight = useMutation(api.highlights.save);
	const highlights = useLiveQuery(() =>
		syncDb.highlights.where("dirty").equals(1).toArray(),
	);
	const look = useLiveQuery(() => syncDb.settings.get("reader"));
	// The versions of places whose share of the text went out on its own.
	const sentShares = useRef(new Set<string>());
	useEffect(() => {
		void signal; // reconnect/backoff trigger; durable rows are re-read below
		if (!books || !entries || !places || !bookmarks || !highlights) {
			return;
		}
		const known = new Set(books.map((book) => book._id));
		// Another device saved a place that this one never saw. Which of the two it is
		// gets decided in the reader, where someone sees it.
		const own = getSyncDeviceInfo().id;
		const newer = new Map<string, number>(
			entries
				.filter(({ placeDeviceId }) => placeDeviceId !== own)
				.map(({ bookId, placeUpdatedAt }) => [bookId, placeUpdatedAt]),
		);
		const unsent = places
			.filter(
				({ bookId, dirty, syncedServerTime }) =>
					dirty === 1 &&
					known.has(bookId) &&
					(newer.get(bookId) ?? 0) <= syncedServerTime,
			)
			// The last one read last: the library lists them by when they arrived.
			.sort((a, b) => a.editedAt - b.editedAt);
		const marks = bookmarks.filter(({ bookId }) => known.has(bookId));
		const words = highlights.filter(({ bookId }) => known.has(bookId));
		// The server has the place, and not yet how much of the text that is.
		const byBook = new Map(places.map((row) => [row.bookId, row]));
		const shares = entries.flatMap(
			({ bookId, lastBookFraction, placeUpdatedAt: serverTime }) => {
				const row = byBook.get(bookId);
				const share = row?.bookFraction;
				return lastBookFraction === undefined &&
					share !== undefined &&
					row?.dirty === 0 &&
					row.syncedServerTime === serverTime &&
					!sentShares.current.has(`${bookId}:${serverTime}`)
					? [{ bookId, lastBookFraction: share, serverTime }]
					: [];
			},
		);
		const hasLook = Boolean(look?.dirtyFields.length);
		if (
			!hasLook &&
			shares.length + unsent.length + marks.length + words.length === 0
		) {
			return;
		}
		queue.schedule(async (heartbeat) => {
			const sends = [
				...unsent.map(
					({ bookId }) =>
						() =>
							sendPlace(syncDb, bookId, updateProgress),
				),
				...marks.map(
					({ clientKey }) =>
						() =>
							sendBookmark(syncDb, clientKey, { create, rename, remove }),
				),
				...words.map(
					({ clientKey }) =>
						() =>
							sendHighlight(syncDb, clientKey, saveHighlight),
				),
				...shares.map((share) => async () => {
					const key = `${share.bookId}:${share.serverTime}`;
					if (sentShares.current.has(key)) {
						return false;
					}
					await setBookFraction(share);
					sentShares.current.add(key);
					return true;
				}),
				...(hasLook ? [() => sendLook(syncDb, saveLook)] : []),
			];
			for (const send of sends) {
				// Behind another tab, in which the book may be open, this one keeps
				// quiet. It is woken when someone comes back to it.
				if (!heartbeat() || document.visibilityState !== "visible") {
					return;
				}
				try {
					if (await send()) {
						settled();
					}
				} catch (err) {
					retry(err);
				}
			}
		}, "library");
	}, [
		books,
		entries,
		places,
		bookmarks,
		highlights,
		look,
		signal,
		queue,
		retry,
		settled,
		updateProgress,
		setBookFraction,
		create,
		rename,
		remove,
		saveLook,
		saveHighlight,
	]);
}
