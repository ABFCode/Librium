import { db, type LocalBook } from "./db";

// One address for each cover, for as long as the picture is the same. A new one
// would make it blink, and one from the server would load it once more.
type Cover = {
	url: string;
	version: number;
	size: number;
	// It came from the server. This device may have had no room to keep it.
	isFetched: boolean;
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
		for (const { url } of made.values()) {
			URL.revokeObjectURL(url);
		}
		made = new Map();
		tried = new Set();
		failed = new Map();
		owner = db.name;
	}
};

const tell = () => {
	round++;
	for (const listener of listeners) {
		listener();
	}
};
/** Changes when a cover has come in. */
export const coverRound = () => round;
export const onCover = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

const keep = (bookId: string, cover: Cover) => {
	const old = made.get(bookId);
	if (old) {
		URL.revokeObjectURL(old.url);
	}
	made.set(bookId, cover);
};

/** The covers that can be shown, by book. */
export const knownCovers = (books: LocalBook[]): Record<string, string> => {
	check();
	const urls: Record<string, string> = Object.fromEntries(failed);
	for (const { bookId, coverBlob, coverVersion } of books) {
		const version = coverVersion ?? 0;
		const old = made.get(bookId);
		if (
			coverBlob &&
			!(old?.version === version && old.size === coverBlob.size)
		) {
			keep(bookId, {
				url: URL.createObjectURL(coverBlob),
				version,
				size: coverBlob.size,
				isFetched: false,
			});
		} else if (!coverBlob && old && !old.isFetched) {
			// Replaced on another device. The new one is on its way.
			URL.revokeObjectURL(old.url);
			made.delete(bookId);
		}
	}
	for (const [bookId, { url }] of made) {
		urls[bookId] = url;
	}
	return urls;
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
	for (const { bookId, url, version = 0 } of covers) {
		const key = `${bookId}/${version}`;
		if (tried.has(key)) {
			continue;
		}
		tried.add(key);
		queue.push(async () => {
			try {
				// Never a copy from the browser's cache: one that was loaded for an
				// <img> can't be read, and the whole download would fail.
				const response = await fetch(url, { cache: "no-store" });
				if (!response.ok) {
					throw new Error(`${response.status}`);
				}
				const blob = await response.blob();
				if (own.name !== db.name) {
					return;
				}
				keep(bookId, {
					url: URL.createObjectURL(blob),
					version,
					size: blob.size,
					isFetched: true,
				});
				failed.delete(bookId);
				tell();
				await own.books.update(bookId, {
					coverBlob: blob,
					coverType: blob.type || undefined,
					coverVersion: version || undefined,
				});
			} catch {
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

/** Whether a cover can be shown in this very frame. */
export const isCoverReady = (url: string) => ready.has(url);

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
