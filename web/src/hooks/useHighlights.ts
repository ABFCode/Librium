import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { db } from "../lib/db";
import { sendHighlight } from "../lib/sendWaiting";
import { useSyncedRows } from "./useSyncedRows";

/** The highlights of the open book. The library sends those of all others. */
export function useHighlights({
	bookId,
	canQuery,
}: {
	bookId: string;
	canQuery: boolean;
}) {
	const syncDb = db;
	const save = useMutation(api.highlights.save);
	const remote = useQuery(
		api.highlights.listByBook,
		canQuery ? { bookId: bookId as never } : "skip",
	);
	const { rows, add, change } = useSyncedRows({
		table: syncDb.highlights,
		bookId,
		canSend: canQuery,
		remote,
		take: (from) => ({
			bookId,
			sectionIndex: from.sectionIndex,
			fromBlock: from.fromBlock,
			fromOffset: from.fromOffset,
			toBlock: from.toBlock,
			toOffset: from.toOffset,
			text: from.text,
			before: from.before,
			after: from.after,
			color: from.color,
			note: from.note,
		}),
		send: (clientKey) => sendHighlight(syncDb, clientKey, save),
	});
	return { highlights: rows, addHighlight: add, changeHighlight: change };
}
