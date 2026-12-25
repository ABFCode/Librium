import { db, type LocalBook } from "./db";

// Kept while the picture is the same, also between visits: a new URL would make
// every cover on the page blink.
let owner = db.name;
let made = new Map<string, { key: string; url: string }>();

/** The covers on this device, by book. */
export const localCovers = (books: LocalBook[]): Record<string, string> => {
	if (owner !== db.name) {
		for (const { url } of made.values()) {
			URL.revokeObjectURL(url);
		}
		made = new Map();
		owner = db.name;
	}
	const urls: Record<string, string> = {};
	for (const { bookId, coverBlob, coverVersion } of books) {
		const key = `${coverVersion ?? 0}:${coverBlob?.size}`;
		const old = made.get(bookId);
		if (old && old.key !== key) {
			URL.revokeObjectURL(old.url);
			made.delete(bookId);
		}
		if (coverBlob) {
			const cover = made.get(bookId) ?? {
				key,
				url: URL.createObjectURL(coverBlob),
			};
			made.set(bookId, cover);
			urls[bookId] = cover.url;
		}
	}
	return urls;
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
