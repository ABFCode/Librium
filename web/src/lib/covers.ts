import { db, type LocalBook } from "./db";
import { ConnectionLostError, download } from "./transfer";

// One address for each cover, for as long as the picture is the same. A new one
// would make it blink, and one from the server would load it once more.
type Cover = {
	blob: Blob;
	// Made when it is first shown: hundreds at once would hold up the page.
	url?: string;
	version: number;
	// Came from the server, and isn't kept on this device yet. The book's row can
	// come later than its cover, and a private tab has no room for files.
	isUnsaved?: boolean;
	isFetched: boolean;
};

const urlOf = (cover: Cover) => {
	cover.url ??= URL.createObjectURL(cover.blob);
	return cover.url;
};
const drop = (cover: Cover | undefined) => {
	if (cover?.url) {
		URL.revokeObjectURL(cover.url);
	}
};

let owner = db.name;
let made = new Map<string, Cover>();
// By book and version: each one is tried once until the page closes.
let tried = new Set<string>();
let failed = new Map<string, string>();
let round = 0;
const listeners = new Set<() => void>();

const check = () => {
	if (owner !== db.name) {
		for (const cover of made.values()) {
			drop(cover);
		}
		made = new Map();
		tried = new Set();
		failed = new Map();
		owner = db.name;
	}
};

// Several downloads may finish together. Refresh the library and
// persist their covers at most once per frame.
let scheduled = false;
const tell = () => {
	if (scheduled) return;
	scheduled = true;
	requestAnimationFrame(() => {
		scheduled = false;
		round++;
		for (const listener of listeners) listener();
	});
};
/** Changes when a cover has come in. */
export const coverRound = () => round;
export const onCover = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

const keep = (bookId: string, cover: Cover) => {
	drop(made.get(bookId));
	made.set(bookId, cover);
};

/** The covers that can be shown, by book. Ask with `in` whether there is one. */
export const knownCovers = (books: LocalBook[]): Record<string, string> => {
	check();
	const urls: Record<string, string> = Object.fromEntries(failed);
	for (const { bookId, coverBlob, coverVersion } of books) {
		const version = coverVersion ?? 0;
		const old = made.get(bookId);
		if (old?.isFetched && version < old.version) {
			// The one inside the book's file, or one that was replaced since.
			continue;
		}
		if (
			coverBlob &&
			!(old?.version === version && old.blob.size === coverBlob.size)
		) {
			keep(bookId, {
				blob: coverBlob,
				version,
				isFetched: false,
			});
		} else if (!coverBlob && old && !old.isFetched) {
			// Replaced on another device. The new one is on its way.
			drop(old);
			made.delete(bookId);
		}
	}
	for (const [bookId, cover] of made) {
		Object.defineProperty(urls, bookId, {
			get: () => urlOf(cover),
			enumerable: true,
			configurable: true,
		});
	}
	return urls;
};

// A replacement can arrive while the last download is still in memory.
export const coverIsOlder = (bookId: string, version: number | undefined) => {
	check();
	return version !== undefined && (made.get(bookId)?.version ?? 0) < version;
};

/** Keeps what was fetched, for the books that have a row by now. */
export const saveCovers = async (books: LocalBook[]) => {
	check();
	const own = db;
	const pending = new Map<string, Cover>();
	for (const { bookId, coverVersion } of books) {
		const cover = made.get(bookId);
		if (!cover?.isUnsaved || (coverVersion ?? 0) >= cover.version) continue;
		cover.isUnsaved = false;
		pending.set(bookId, cover);
	}
	if (!pending.size) return;
	try {
		await own.transaction("rw", own.books, async () => {
			const live = await own.books.bulkGet([...pending.keys()]);
			const updates: LocalBook[] = [];
			for (const row of live) {
				if (!row) continue;
				const cover = pending.get(row.bookId);
				if (!cover || (row.coverVersion ?? 0) >= cover.version) continue;
				updates.push({
					...row,
					coverBlob: cover.blob,
					coverType: cover.blob.type || undefined,
					coverVersion: cover.version,
				});
			}
			if (updates.length) await own.books.bulkPut(updates);
		});
	} catch {
		// No room. Fetch again the next time the page is opened.
	}
};

const AT_ONCE = 4;
let queue: (() => Promise<void>)[] = [];
let running = 0;
const work = async () => {
	if (running >= AT_ONCE) {
		return;
	}
	running++;
	for (let next = queue.shift(); next; next = queue.shift()) {
		await next();
	}
	running--;
};

/**
 * Gets covers from the server, each of them once, shows them and keeps them on
 * this device.
 */
export const fetchCovers = (
	covers: { bookId: string; url: string; version: number | undefined }[],
) => {
	check();
	const own = db;
	// 1: older than any that was replaced, but known to come from the server.
	for (const { bookId, url, version = 1 } of covers) {
		const key = `${bookId}/${version}`;
		if (tried.has(key)) {
			continue;
		}
		tried.add(key);
		queue.push(async () => {
			try {
				const blob = await download(url, undefined, 1);
				if (own !== db || (made.get(bookId)?.version ?? 0) > version) {
					return;
				}
				keep(bookId, {
					blob,
					version,
					isUnsaved: true,
					isFetched: true,
				});
				failed.delete(bookId);
				tell();
			} catch (error) {
				if (error instanceof ConnectionLostError) {
					window.addEventListener(
						"online",
						() => {
							tried.delete(key);
							fetchCovers([{ bookId, url, version }]);
						},
						{ once: true },
					);
				}
				if (own.name === db.name && !made.has(bookId)) {
					// Then the page shows it from there.
					failed.set(bookId, url);
					tell();
				}
			}
		});
	}
	for (let i = 0; i < AT_ONCE; i++) {
		void work();
	}
};

/** For tests: as if the page had just opened. */
export const forgetCovers = () => {
	queue = [];
	owner = "";
	check();
};

// Decoded and held on to, or the browser would drop them and show a gap first.
const ready = new Map<string, HTMLImageElement>();
const MOST = 60;
const seen = new Set<string>();

/** Whether a cover can be shown without fading in. */
export const isCoverReady = (url: string) => ready.has(url) || seen.has(url);
export const coverSeen = (url: string) => {
	seen.add(url);
};

export const readyCovers = (urls: string[]) => {
	for (const url of urls.slice(0, MOST)) {
		if (ready.has(url)) {
			continue;
		}
		const image = new Image();
		image.src = url;
		void image.decode().then(
			() => {
				ready.set(url, image);
				for (const old of ready.keys()) {
					if (ready.size <= MOST) {
						break;
					}
					ready.delete(old);
				}
			},
			() => {
				// It shows by itself, or its plain cover stays.
			},
		);
	}
};
