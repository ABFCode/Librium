import type { Table } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useRef } from "react";
import type { SyncedRow } from "../lib/db";
import { mergeRows } from "../lib/mergeRows";
import { useSyncPushQueue } from "./useSyncPushQueue";
import { useSyncWakeSignal } from "./useSyncWakeSignal";

type Remote = { clientKey: string; updatedAt: number; deletedAt?: number };

type SyncedRowsArgs<Row extends SyncedRow, From extends Remote> = {
	table: Table<Row, string>;
	// Which of them, by the index on books. All without it.
	bookId?: string;
	canSend: boolean;
	// What the server has of these. Undefined while that isn't known.
	remote: From[] | undefined;
	/** What of it is kept here, without the versions. */
	take: (from: From, here: Row | undefined) => Omit<Row, keyof SyncedRow>;
	send: (clientKey: string) => Promise<boolean>;
	/** Of those that this device doesn't have yet, before they are kept. */
	prepare?: (
		news: From[],
		keep: (ready: From[]) => Promise<unknown>,
	) => Promise<unknown>;
};

/**
 * Things that are saved as a whole, on this device first and in step with others.
 * See sendWhole for how they go out.
 */
export function useSyncedRows<Row extends SyncedRow, From extends Remote>({
	table,
	bookId,
	canSend,
	remote,
	take,
	send,
	prepare,
}: SyncedRowsArgs<Row, From>) {
	const { signal, retry, settled } = useSyncWakeSignal();
	const queue = useSyncPushQueue(retry);
	const local = useLiveQuery(
		() =>
			bookId === undefined
				? table.toArray()
				: table.where("bookId").equals(bookId).toArray(),
		[table, bookId],
	);
	const latest = useRef({ take, send, prepare });
	latest.current = { take, send, prepare };

	// Takes over what other devices changed. Writes only what changes something.
	useEffect(() => {
		if (!remote || !local) {
			return;
		}
		const { take, prepare } = latest.current;
		const here = new Set(local.map((row) => row.clientKey));
		const news = remote.filter(
			(row) => !row.deletedAt && !here.has(row.clientKey),
		);
		const merge = (found: From[]) => {
			const ready = new Map(found.map((row) => [row.clientKey, row]));
			return mergeRows(
				table,
				remote.map((row) => ready.get(row.clientKey) ?? row),
				local,
				take,
			);
		};
		const merged =
			prepare && news.length > 0 ? prepare(news, merge) : merge([]);
		void merged.catch(() => {
			// Tried again with the next change.
		});
	}, [remote, local, table]);

	useEffect(() => {
		void signal; // reconnect/backoff trigger; durable rows are re-read below
		const waiting = local?.filter((row) => row.dirty) ?? [];
		if (!canSend || waiting.length === 0) {
			return;
		}
		queue.schedule(async (heartbeat) => {
			for (const { clientKey } of waiting) {
				if (!heartbeat()) {
					return;
				}
				try {
					if (await latest.current.send(clientKey)) {
						settled();
					}
				} catch (err) {
					retry(err);
				}
			}
		}, bookId ?? table.name);
	}, [canSend, local, signal, queue, retry, settled, bookId, table.name]);

	const add = useCallback(
		async (row: Omit<Row, keyof SyncedRow>) => {
			const now = Date.now();
			const clientKey = crypto.randomUUID();
			await table.put({
				...row,
				clientKey,
				createdAt: now,
				editedAt: now,
				dirty: 1,
				syncedServerTime: 0,
			} as Row);
			return clientKey;
		},
		[table],
	);
	const change = useCallback(
		(clientKey: string, what: Partial<Omit<Row, keyof SyncedRow>> | "delete") =>
			table
				.where("clientKey")
				.equals(clientKey)
				.filter((row) => !row.deletedAt)
				.modify((row) => {
					Object.assign(
						row,
						what === "delete" ? { deletedAt: Date.now() } : what,
					);
					row.editedAt = Math.max(Date.now(), row.editedAt + 1);
					row.dirty = 1;
				}),
		[table],
	);
	return { rows: local, add, change };
}
