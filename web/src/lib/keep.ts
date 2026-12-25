// What pages know stays known when they are left, so that coming back shows them
// as they were instead of building them up again. All of it belongs to one
// account, and another account starts with nothing.
import { liveQuery, type Subscription } from "dexie";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { localCovers, readyCovers } from "./covers";
import { db, type LibriumDatabase, type LocalBook } from "./db";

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

const TABLES = {
	books: (own: LibriumDatabase) => own.books.toArray(),
	progress: (own: LibriumDatabase) => own.progress.toArray(),
	bookStatus: (own: LibriumDatabase) => own.bookStatus.toArray(),
	collections: (own: LibriumDatabase) => own.collections.toArray(),
	collectionBooks: (own: LibriumDatabase) => own.collectionBooks.toArray(),
};
type TableName = keyof typeof TABLES;
type Rows<K extends TableName> = Awaited<ReturnType<(typeof TABLES)[K]>>;

const watch = (table: TableName): Watched => {
	check();
	const known = watched.get(table);
	if (known) {
		return known;
	}
	const database = db;
	const entry: Watched = {
		value: undefined,
		listeners: new Set(),
		subscription: liveQuery(
			(): Promise<unknown> => TABLES[table](database),
		).subscribe({
			next: (value) => {
				entry.value = value;
				for (const listener of entry.listeners) {
					listener();
				}
			},
			// The database is closed when the account changes.
			error: () => {},
		}),
	};
	watched.set(table, entry);
	return entry;
};

/**
 * Like useLiveQuery for a whole table, but it goes on watching after the page is
 * left. The rows are there at once on the next visit, and they are up to date.
 */
export const useKeptTable = <K extends TableName>(
	table: K,
): Rows<K> | undefined => {
	const entry = watch(table);
	return useSyncExternalStore(
		useCallback(
			(listener: () => void) => {
				entry.listeners.add(listener);
				return () => entry.listeners.delete(listener);
			},
			[entry],
		),
		() => entry.value as Rows<K> | undefined,
	);
};

/** Has the library ready before anyone goes there. */
export const warmLibrary = () => {
	for (const table of Object.keys(TABLES) as TableName[]) {
		watch(table);
	}
	// The reader's typefaces, or the first book opened would change its lines.
	for (const font of ['"IBM Plex Sans"', '"Fraunces Variable"']) {
		void document.fonts.load(`16px ${font}`);
	}
	const books = watch("books");
	const ready = () => {
		if (books.value) {
			books.listeners.delete(ready);
			readyCovers(Object.values(localCovers(books.value as LocalBook[])));
		}
	};
	books.listeners.add(ready);
	ready();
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
