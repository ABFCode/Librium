// What is drawn for a book, and the pictures kept on this device.
import { type BlockPayload, blockToText } from "../blockText";
import { cleanerFor } from "../bookCleaner";
import { chapterAt } from "../chapters";
import {
	chaptersOf,
	db,
	type LocalBookPicture,
	type LocalProgress,
} from "../db";
import { progressOf } from "../progress";
import { bookHue } from "../shelves";
import type { Spot } from "./drawing";
import { type Cloth, clothOf, type Look, shapeOf, thicknessOf } from "./look";
import type { Spread } from "./pages";
import type { Place } from "./place";
import { standInPages } from "./standIn";

/** A book, and how far someone is in it. */
export type OpenedBook = {
	bookId: string;
	title: string;
	chapters: number;
	sectionIndex: number;
	progress: number;
	// The exact place in that chapter, when it is known.
	place?: Place;
};

export type Setting = {
	isDay: boolean;
	hasOwnWords: boolean;
	width: number;
	height: number;
};

export type Scene = OpenedBook & Setting;

// Counts up when the drawing changes, so that kept pictures are drawn again.
const VERSION = 3;
const MOST_KEPT = 40;

const RIGHT_TO_LEFT = /[\u0590-\u08ff]/;
const WIDE = /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g;
/** How much room text takes, in letters. Chinese or Korean ones count double. */
export const roomOf = (text: string) =>
	text.length + (text.match(WIDE)?.length ?? 0);
const roomOfAll = (texts: string[]) =>
	texts.reduce((sum, text) => sum + roomOf(text), 0);
// About as much as fits, and some to spare.
const PAGE = 1500;

export const placeFrom = (
	saved: Pick<LocalProgress, "sectionIndex" | "blockIndex" | "blockOffset">,
): Place => ({
	sectionIndex: saved.sectionIndex,
	blockIndex: saved.blockIndex,
	fraction: Math.round((saved.blockOffset ?? 0) * 20) / 20,
});

/** The exact place, when this device knows it. Otherwise the chapter's start. */
const placeIn = async (
	bookId: string,
	sectionIndex: number,
): Promise<Place> => {
	const saved = await db.progress.get(bookId);
	return saved?.sectionIndex === sectionIndex
		? placeFrom(saved)
		: { sectionIndex, blockIndex: 0, fraction: 0 };
};

const textOf = (blocks: BlockPayload[]) =>
	blocks
		.filter((block) => block.kind !== "heading" && !block.table)
		.map(blockToText)
		.filter(Boolean);

const blocksOf = async (bookId: string, sectionIndex: number) =>
	(await cleanerFor(bookId)).blocks(
		((await db.sections.get([bookId, sectionIndex]))?.blocks ??
			[]) as BlockPayload[],
	);

/** The first page's worth of paragraphs, or the last. */
const atMost = (paragraphs: string[], room: number, isEnd = false) => {
	const kept: string[] = [];
	let used = 0;
	for (const paragraph of isEnd ? [...paragraphs].reverse() : paragraphs) {
		if (used >= room) {
			break;
		}
		used += roomOf(paragraph);
		kept.push(paragraph);
	}
	return isEnd ? kept.reverse() : kept;
};

/** The two pages around a place, as they would lie open in print. */
const ownPages = async (
	bookId: string,
	{ sectionIndex, blockIndex, fraction }: Place,
	{ from = 0, to }: { from?: number; to?: number } = {},
): Promise<Pick<Spread, "starts" | "left" | "right"> | null> => {
	const blocks = await blocksOf(bookId, sectionIndex);
	const whole = textOf(blocks.slice(from, to));
	// Right to left would come out in the wrong order.
	if (whole.length === 0 || RIGHT_TO_LEFT.test(whole.join(""))) {
		return null;
	}
	const before = textOf(blocks.slice(from, blockIndex));
	const after = textOf(blocks.slice(blockIndex, to));
	// Pages end in the middle of paragraphs, too.
	const words = (after[0] ?? "").split(" ");
	const isText = textOf(blocks.slice(blockIndex, blockIndex + 1)).length > 0;
	const read = isText ? Math.floor(words.length * fraction) : 0;
	if (read > 0) {
		before.push(words.slice(0, read).join(" "));
		const unread = words.slice(read).join(" ");
		after.splice(0, 1, ...(unread ? [unread] : []));
	}
	// At the end of a chapter the right page would be empty, so it takes the last
	// page that has something on it.
	while (roomOfAll(after) < PAGE * 0.7 && before.length > 0) {
		after.unshift(before.pop() ?? "");
	}
	const come = roomOfAll(before);
	if (come < PAGE * 0.6) {
		const earlier =
			from > 0
				? blocks.slice(0, from)
				: sectionIndex > 0
					? await blocksOf(bookId, sectionIndex - 1)
					: [];
		const previous = textOf(earlier);
		return {
			starts: "right",
			left: atMost(previous, PAGE, true),
			right: atMost(whole, PAGE),
		};
	}
	if (come < PAGE * 1.5) {
		return { starts: "left", left: atMost(whole, PAGE * 2), right: [] };
	}
	return {
		starts: null,
		left: atMost(before, PAGE, true),
		right: atMost(after, PAGE),
	};
};

/** The first chapter with something to read: books begin with a cover. */
const firstWords = async (bookId: string) => {
	for (let index = 0; index < 6; index++) {
		const text = textOf(await blocksOf(bookId, index));
		if (roomOfAll(text) > 600) {
			return RIGHT_TO_LEFT.test(text.join("")) ? null : atMost(text, PAGE);
		}
	}
	return null;
};

export const spreadOf = async (
	{
		bookId,
		title,
		hasOwnWords,
	}: Pick<Scene, "bookId" | "title" | "hasOwnWords">,
	place: Place,
	progress: number,
): Promise<Spread> => {
	const standIn = standInPages(place.sectionIndex);
	if (progress === 0) {
		// The first page, with nothing before it.
		const own = hasOwnWords ? await firstWords(bookId) : null;
		return {
			title: "",
			chapter: title,
			starts: "right",
			left: [],
			right: own ?? standIn.right,
		};
	}
	const chapters = await chaptersOf(bookId);
	const open =
		chapters[chapterAt(chapters, place.sectionIndex, place.blockIndex)];
	const chapter =
		(await cleanerFor(bookId)).text(open?.title ?? "") ||
		`Chapter ${(place.sectionIndex + 1).toLocaleString()}`;
	const own = hasOwnWords ? await ownPages(bookId, place, open) : null;
	return { title, chapter, starts: "right", ...(own ?? standIn) };
};

const clothFor = async (bookId: string, title: string): Promise<Cloth> => {
	const plain = { hue: bookHue(title), saturation: 36, lightness: 27 };
	try {
		const cover = (await db.books.get(bookId))?.coverBlob;
		if (!cover) {
			return plain;
		}
		const size = { resizeWidth: 24, resizeHeight: 36 };
		const small = await createImageBitmap(cover, size);
		const pen = new OffscreenCanvas(24, 36).getContext("2d");
		pen?.drawImage(small, 0, 0);
		const pixels = pen?.getImageData(0, 0, 24, 36).data;
		return (pixels && clothOf(pixels)) ?? plain;
	} catch {
		return plain;
	}
};

export const keepPicture = async (picture: LocalBookPicture) => {
	try {
		await db.transaction("rw", db.books, db.bookPictures, async () => {
			// Deleted while it was drawn.
			if (!(await db.books.get(picture.bookId))) {
				return;
			}
			await db.bookPictures.put(picture);
			const extra = (await db.bookPictures.count()) - MOST_KEPT;
			if (extra > 0) {
				await db.bookPictures.orderBy("drawnAt").limit(extra).delete();
			}
		});
	} catch {
		// No room: it is drawn again next time.
	}
};

/** Whether a kept picture still fits the page without looking soft or cut off. */
export const fits = (
	picture: { width: number; height: number },
	{ width, height }: { width: number; height: number },
) => {
	const stretch = picture.width / picture.height / (width / height);
	return (
		stretch > 0.88 &&
		stretch < 1.14 &&
		picture.width > Math.min(width, 1900) * 0.85
	);
};

/** The picture kept for this book in this light, also when it is out of date. */
export const keptPicture = async (
	bookId: string,
	{ isDay, hasOwnWords, width, height }: Setting,
) => {
	const picture = await db.bookPictures.get([
		bookId,
		isDay ? "day" : "night",
		shapeOf(width, height),
	]);
	// Someone who hides their words must not see them for even a moment.
	return picture?.hasOwnWords && !hasOwnWords ? undefined : picture;
};

export type Plan = Pick<
	LocalBookPicture,
	| "bookId"
	| "sky"
	| "shape"
	| "key"
	| "sectionIndex"
	| "place"
	| "progress"
	| "hasOwnWords"
> & { look: Look; spot: Spot };

/** Small steps, so that the picture isn't drawn again for every page read. */
export const roundProgress = (progress: number) =>
	// Someone on the second chapter of a thousand has started, though.
	progress > 0 ? Math.max(0.005, Math.round(progress * 200) / 200) : 0;

export const planFor = async (scene: Scene): Promise<Plan> => {
	const { bookId, title, sectionIndex, isDay, hasOwnWords } = scene;
	const shape = shapeOf(scene.width, scene.height);
	const progress = roundProgress(scene.progress);
	const place = scene.place ?? (await placeIn(bookId, sectionIndex));
	const [cloth, spread] = await Promise.all([
		clothFor(bookId, title),
		spreadOf(scene, place, progress),
	]);
	const look = { isDay, shape, cloth, thickness: thicknessOf(scene.chapters) };
	return {
		bookId,
		sky: isDay ? "day" : "night",
		shape,
		key: JSON.stringify([VERSION, look, progress, spread]),
		sectionIndex,
		place,
		progress,
		hasOwnWords,
		look,
		spot: { place, progress, spread },
	};
};

export const pictureOf = (
	{ look: _look, spot: _spot, ...plan }: Plan,
	blob: Blob,
	{ width, height }: { width: number; height: number },
): LocalBookPicture => ({ ...plan, blob, width, height, drawnAt: Date.now() });

/** Where a kept picture is open. Older ones know only the chapter. */
export const placeOf = ({ place, sectionIndex }: LocalBookPicture): Place =>
	place ?? { sectionIndex, blockIndex: 0, fraction: 0 };

// The size the library's picture had last. Pictures drawn ahead have the same, or
// the book would shift a little when it is drawn again.
let librarySize: { width: number; height: number } | null = null;
let windowWidth = 0;
export const rememberSize = (size: { width: number; height: number }) => {
	librarySize = size;
	windowWidth = window.innerWidth;
};
/** As in library.css when the library hasn't been open in this window. */
export const sizeAhead = () =>
	librarySize && windowWidth === window.innerWidth
		? librarySize
		: {
				width: document.documentElement.clientWidth,
				height: window.innerWidth < 820 ? 566 : 614,
			};

/** The book as this device knows it, without asking the server. */
export const bookOnDevice = async (
	bookId: string,
): Promise<OpenedBook | null> => {
	const [book, place] = await Promise.all([
		db.books.get(bookId),
		db.progress.get(bookId),
	]);
	if (!book) {
		return null;
	}
	const chapters = book.sectionCount;
	const sectionIndex = place?.sectionIndex ?? 0;
	return {
		bookId,
		title: book.title,
		chapters,
		sectionIndex,
		progress: progressOf(place, chapters),
	};
};

// The book the library opened with last. Its picture can be there before the
// library itself is.
const LAST_KEY = "librium:open-book";
export const rememberOpenBook = (bookId: string) => {
	try {
		localStorage.setItem(LAST_KEY, bookId);
	} catch {
		// Storage unavailable: the ready-made picture comes first.
	}
};
export const lastOpenBook = () => {
	try {
		return localStorage.getItem(LAST_KEY);
	} catch {
		return null;
	}
};
