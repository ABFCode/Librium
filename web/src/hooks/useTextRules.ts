import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { db, type LocalTextRule, type SyncedRow } from "../lib/db";
import { sendRule } from "../lib/sendWaiting";
import { useSyncedRows } from "./useSyncedRows";

export type RuleDraft = Omit<LocalTextRule, keyof SyncedRow>;

/**
 * The corrections to how books are shown. For the library and the reader, so that
 * none waits for its book.
 */
export function useTextRules({ canQuery }: { canQuery: boolean }) {
	const syncDb = db;
	const save = useMutation(api.textRules.save);
	const remote = useQuery(api.textRules.listByUser, canQuery ? {} : "skip");
	const { rows, add, change } = useSyncedRows({
		table: syncDb.textRules,
		canSend: canQuery,
		remote,
		take: ({ bookId, series, find, replace, isLine, isOff }) => ({
			bookId: bookId as string,
			series,
			find,
			replace,
			isLine,
			isOff,
		}),
		send: (clientKey) => sendRule(syncDb, clientKey, save),
	});
	return { rules: rows, addRule: add, changeRule: change };
}
