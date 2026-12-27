// What pages know stays known when they are left, so that coming back shows them
// as they were instead of building them up again. All of it belongs to one
// account, and another account starts with nothing.
import { liveQuery, type Subscription } from "dexie";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { knownCovers, readyCovers } from "./covers";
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
	answersOwner = "";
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
	for (const font of [
		'16px "Literata Variable"',
		'italic 16px "Literata Variable"',
		'16px "Hanken Grotesk Variable"',
		'16px "Atkinson Hyperlegible Next Variable"',
	]) {
		void document.fonts.load(font);
	}
	const books = watch("books");
	const ready = () => {
		if (books.value) {
			books.listeners.delete(ready);
			const covers = knownCovers(books.value as LocalBook[]);
			const first = Object.keys(covers).slice(0, 20);
			readyCovers(first.map((bookId) => covers[bookId]));
		}
	};
	books.listeners.add(ready);
	ready();
};

// Answers are kept on this device as well, for the first moment after the page is
// opened.
let hasAnswers = false;
let answersOwner = "";
const answerListeners = new Set<() => void>();
const loadAnswers = () => {
	check();
	if (answersOwner === db.name) {
		return;
	}
	const own = db;
	answersOwner = own.name;
	hasAnswers = false;
	void own.answers
		.toArray()
		.then((rows) => {
			if (own.name !== db.name) {
				return;
			}
			for (const { key, value } of rows) {
				if (!answers.has(key)) {
					answers.set(key, value);
				}
			}
		})
		.catch(() => {
			// Then the page waits for the server.
		})
		.finally(() => {
			if (own.name === db.name) {
				hasAnswers = true;
				for (const listener of answerListeners) {
					listener();
				}
			}
		});
};
const onAnswers = (listener: () => void) => {
	answerListeners.add(listener);
	return () => answerListeners.delete(listener);
};

/** Whether it is known what the server said last. */
export const useHasAnswers = () => {
	loadAnswers();
	return useSyncExternalStore(onAnswers, () => hasAnswers);
};

/**
 * The server's last answer, until there is a new one. Only for showing: it may be
 * out of date, so nothing may be deleted or saved because of it.
 */
export const useLastAnswer = <T>(
	key: string,
	answer: T | undefined,
): T | undefined => {
	useHasAnswers();
	useEffect(() => {
		if (answer !== undefined) {
			answers.set(key, answer);
			void db.answers.put({ key, value: answer }).catch(() => {
				// No room: next time the page waits for the server.
			});
		}
	}, [key, answer]);
	return answer ?? (answers.get(key) as T | undefined);
};
