import { useMutation, useQuery } from "convex/react";
import { useCallback, useMemo } from "react";
import { api } from "../../convex/_generated/api";
import { db, type LocalHighlight, type SyncedRow } from "../lib/db";
import { highlightsHere, keepHere, makeMarker } from "../lib/places";
import { sendHighlight } from "../lib/sendWaiting";
import { useSyncedRows } from "./useSyncedRows";

/** The highlights of the open book. The library sends those of all others. */
export function useHighlights({
	bookId,
	canQuery,
	text = null,
}: {
	bookId: string;
	canQuery: boolean;
	// The text that the places given here count in.
	text?: { edition?: string } | null;
}) {
	const syncDb = db;
	const save = useMutation(api.highlights.save);
	const remote = useQuery(
		api.highlights.listByBook,
		canQuery ? { bookId: bookId as never, knowsEditions: true } : "skip",
	);
	const { rows, add, change } = useSyncedRows({
		table: syncDb.highlights,
		bookId,
		canSend: canQuery,
		remote,
		prepare: (news, keep) =>
			keepHere(
				syncDb,
				bookId,
				syncDb.highlights,
				() => highlightsHere(syncDb, bookId, news),
				keep,
			),
		take: (from, here) => {
			// Its words never change, and where they are in this text is known here.
			const place = here ?? from;
			return {
				bookId,
				sectionIndex: place.sectionIndex,
				fromBlock: place.fromBlock,
				fromOffset: place.fromOffset,
				toBlock: place.toBlock,
				toOffset: place.toOffset,
				edition: place.edition,
				text: from.text,
				before: from.before,
				after: from.after,
				progress: from.progress,
				chapter: from.chapter,
				color: from.color,
				note: from.note,
			};
		},
		send: (clientKey) => sendHighlight(syncDb, clientKey, save),
	});
	const markerOf = useMemo(() => makeMarker(syncDb, bookId), [bookId]);
	const addHighlight = useCallback(
		async (row: Omit<LocalHighlight, keyof SyncedRow>) => {
			const mark = await markerOf(
				{ sectionIndex: row.sectionIndex, blockIndex: row.fromBlock },
				text?.edition,
			);
			return syncDb.transaction(
				"rw",
				syncDb.books,
				syncDb.highlights,
				async () => {
					const book = await syncDb.books.get(bookId);
					if (mark === null || (mark && book?.edition !== mark.edition)) {
						throw new Error(
							"This book was updated just now. Please try again.",
						);
					}
					return add({
						...row,
						edition: mark?.edition,
						progress: mark?.progress,
						chapter: mark?.chapter,
					});
				},
			);
		},
		[add, markerOf, text?.edition, bookId],
	);
	return { highlights: rows, addHighlight, changeHighlight: change };
}
