import { useMutation, useQuery } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect } from "react";
import { api } from "../../convex/_generated/api";
import { db, type LocalTextRule } from "../lib/db";
import { sendRule } from "../lib/sendWaiting";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

export type RuleDraft = Pick<
	LocalTextRule,
	"bookId" | "series" | "find" | "replace" | "isLine"
> & { isOff?: boolean };

/**
 * The corrections to how books are shown, on this device first and in step with the
 * others. For the library and the reader, so that none waits for its book.
 */
export function useTextRules({ canQuery }: { canQuery: boolean }) {
	const syncDb = db;
	const save = useMutation(api.textRules.save);
	const { signal, retry, settled } = useSyncWakeSignal();
	const queue = useSyncPushQueue(retry);
	const remote = useQuery(api.textRules.listByUser, canQuery ? {} : "skip");
	const local = useLiveQuery(() => syncDb.textRules.toArray());

	// Takes over what other devices changed. Writes only what changes something.
	useEffect(() => {
		if (!remote || !local) {
			return;
		}
		const known = new Map(local.map((rule) => [rule.clientKey, rule]));
		const news = remote.filter(({ clientKey, updatedAt, deletedAt }) => {
			const rule = known.get(clientKey);
			return rule
				? updatedAt > rule.syncedServerTime && (!rule.dirty || deletedAt)
				: !deletedAt;
		});
		if (news.length === 0) {
			return;
		}
		void syncDb
			.transaction("rw", syncDb.textRules, async () => {
				for (const rule of news) {
					const live = await syncDb.textRules.get(rule.clientKey);
					if (
						live &&
						(rule.updatedAt <= live.syncedServerTime ||
							(live.dirty && !rule.deletedAt))
					) {
						continue;
					}
					await syncDb.textRules.put({
						clientKey: rule.clientKey,
						bookId: rule.bookId,
						series: rule.series,
						find: rule.find,
						replace: rule.replace,
						isLine: rule.isLine,
						isOff: rule.isOff,
						createdAt: rule.createdAt,
						deletedAt: rule.deletedAt,
						editedAt: Math.max(live?.editedAt ?? 0, rule.updatedAt),
						dirty: 0,
						syncedServerTime: rule.updatedAt,
					});
				}
			})
			.catch(() => {
				// Tried again with the next change.
			});
	}, [remote, local]);

	useEffect(() => {
		void signal; // reconnect/backoff trigger; durable rows are re-read below
		if (!canQuery || !local?.some((rule) => rule.dirty)) {
			return;
		}
		queue.schedule(async (heartbeat) => {
			const waiting = await syncDb.textRules
				.filter((rule) => rule.dirty === 1)
				.primaryKeys();
			for (const clientKey of waiting) {
				if (!heartbeat()) {
					return;
				}
				try {
					if (await sendRule(syncDb, clientKey, save)) {
						settled();
					}
				} catch (err) {
					retry(err);
				}
			}
		});
	}, [canQuery, local, signal, queue, retry, settled, save]);

	const addRule = useCallback(async (draft: RuleDraft) => {
		const now = Date.now();
		const clientKey = crypto.randomUUID();
		await syncDb.textRules.put({
			...draft,
			clientKey,
			createdAt: now,
			editedAt: now,
			dirty: 1,
			syncedServerTime: 0,
		});
		return clientKey;
	}, []);
	const changeRule = useCallback(
		(clientKey: string, change: Partial<RuleDraft> | "delete") =>
			syncDb.textRules
				.where("clientKey")
				.equals(clientKey)
				.filter((rule) => !rule.deletedAt)
				.modify((rule) => {
					Object.assign(
						rule,
						change === "delete" ? { deletedAt: Date.now() } : change,
					);
					rule.editedAt = Math.max(Date.now(), rule.editedAt + 1);
					rule.dirty = 1;
				}),
		[],
	);

	return { rules: local, addRule, changeRule };
}
