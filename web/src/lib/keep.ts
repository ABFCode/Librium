// What pages know stays known when they are left, so that coming back shows them
// as they were instead of building them up again. All of it belongs to one
// account, and another account starts with nothing.
import { liveQuery, type Subscription } from "dexie";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { db, type LibriumDatabase } from "./db";

type Watched = {
	value: unknown;
	listeners: Set<() => void>;
	subscription: Subscription;
};

let owner = db.name;
let watched = new Map<string, Watched>();
let answers = new Map<string, unknown>();

export const forgetKept = () => {
	for (const { subscription } of watched.values()) {
		subscription.unsubscribe();
	}
	watched = new Map();
	answers = new Map();
	owner = db.name;
};
const check = () => {
	if (owner !== db.name) {
		forgetKept();
	}
};

/**
 * Like useLiveQuery, but it goes on watching after the page is left. The answer
 * is there at once on the next visit, and it is up to date.
 */
export const useKeptQuery = <T>(
	key: string,
	query: (database: LibriumDatabase) => Promise<T>,
): T | undefined => {
	check();
	let entry = watched.get(key);
	if (!entry) {
		const database = db;
		const created: Watched = {
			value: undefined,
			listeners: new Set(),
			subscription: liveQuery(() => query(database)).subscribe({
				next: (value) => {
					created.value = value;
					for (const listener of created.listeners) {
						listener();
					}
				},
				// The database is closed when the account changes.
				error: () => {},
			}),
		};
		entry = created;
		watched.set(key, entry);
	}
	const { listeners } = entry;
	const current = entry;
	return useSyncExternalStore(
		useCallback(
			(listener: () => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			[listeners],
		),
		() => current.value as T | undefined,
	);
};

/**
 * The server's last answer, until there is a new one. Only for showing: it may be
 * out of date, so nothing may be deleted or saved because of it.
 */
export const useLastAnswer = <T>(
	key: string,
	answer: T | undefined,
): T | undefined => {
	check();
	useEffect(() => {
		if (answer !== undefined) {
			answers.set(key, answer);
		}
	}, [key, answer]);
	return answer ?? (answers.get(key) as T | undefined);
};
