import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";
import type { api } from "../../convex/_generated/api";
import {
	db,
	deleteLocalBook,
	type LibriumDatabase,
	type LocalBook,
} from "../lib/db";
import { mergeShelf } from "../lib/librarySync";

// Grace period before purging a local book missing from the remote list —
// covers the moment between a fresh import's local write and the reactive
// remote list catching up.
const PURGE_GRACE_MS = 60_000;
// When the only file of a book is on this device, the list has to be newer than it
// by this. It can have been on its way.
const NEWER_MS = 2_000;

const bookIdsIn = async ({
	progress,
	bookStatus,
	bookmarks,
	collectionBooks,
	highlights,
	textRules,
}: LibriumDatabase) =>
	new Set(
		(
			await Promise.all([
				progress.toCollection().primaryKeys(),
				bookStatus.toCollection().primaryKeys(),
				bookmarks.orderBy("bookId").uniqueKeys(),
				collectionBooks.orderBy("bookId").uniqueKeys(),
				highlights.orderBy("bookId").uniqueKeys(),
				// Those for a series outlive the book they were made in.
				textRules
					.filter((rule) => !rule.series)
					.toArray()
					.then((rules) => rules.map(({ bookId }) => bookId)),
			])
		).flat() as string[],
	);

type ShelfReconcileArgs = {
	// What the server has, and never an older answer: books are deleted by it.
	remoteBooks: FunctionReturnType<typeof api.books.listByOwner> | undefined;
	localBooks: LocalBook[] | undefined;
};

/**
 * Purges local copies of books deleted elsewhere, and fills in shelf rows for
 * books imported on another device.
 */
export function useShelfReconcile({
	remoteBooks,
	localBooks,
}: ShelfReconcileArgs) {
	const libraryDb = db;
	const [round, setRound] = useState(0);
	// When this list came. A tab whose connection has died goes on with an old one,
	// in which a book that another tab has just added is missing. The device may have
	// its only copy.
	// One that is here from the start can be from before, too.
	const list = useRef({ remoteBooks, since: 0 });
	if (list.current.remoteBooks !== remoteBooks) {
		list.current = { remoteBooks, since: Date.now() };
	}
	useEffect(() => {
		void round; // once more when the grace period of a missing book is over
		if (!remoteBooks || localBooks === undefined) {
			return;
		}
		const remoteIds = new Set(remoteBooks.map((b) => b._id as string));
		// This run reads a localBooks snapshot; if a seed/download writes a full
		// row while the loop is mid-flight, `cancelled` stops the stale run from
		// blindly overwriting it (React can't abort the IIFE), and the insert
		// below re-reads inside a transaction as a second guard.
		let cancelled = false;
		const { since } = list.current;
		const isGone = (local: LocalBook) =>
			!remoteIds.has(local.bookId) && since > local.addedAt;
		const graces = localBooks
			.filter(isGone)
			.map((local) => PURGE_GRACE_MS - (Date.now() - local.addedAt))
			.filter((ms) => ms >= 0);
		const timer =
			graces.length > 0
				? window.setTimeout(
						() => setRound((count) => count + 1),
						Math.min(...graces, PURGE_GRACE_MS) + 100,
					)
				: undefined;
		void (async () => {
			for (const local of localBooks) {
				if (cancelled) {
					return;
				}
				if (isGone(local) && Date.now() - local.addedAt > PURGE_GRACE_MS) {
					try {
						if (
							since <= local.addedAt + NEWER_MS &&
							(await libraryDb.pendingUploads.get(local.bookId))
						) {
							continue;
						}
						await deleteLocalBook(local.bookId, libraryDb);
					} catch {
						// Retried on the next reconcile.
					}
				}
			}
			// What was left of one that this device had no shelf row for. The server
			// would refuse a change to it again and again.
			const here = new Set(localBooks.map((b) => b.bookId));
			try {
				for (const bookId of await bookIdsIn(libraryDb)) {
					if (cancelled) {
						return;
					}
					if (!remoteIds.has(bookId) && !here.has(bookId)) {
						await deleteLocalBook(bookId, libraryDb);
					}
				}
			} catch {
				// Retried on the next reconcile.
			}
			if (!cancelled) {
				try {
					await mergeShelf(libraryDb, remoteBooks, localBooks);
				} catch {
					// IndexedDB unavailable — shelf still renders from the server.
				}
			}
		})();
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [remoteBooks, localBooks, round]);
}
