// What is drawn for a book, and the pictures kept on this device.
import { type BlockPayload, blockToText } from "../blockText";
import { db, type LocalBookPicture } from "../db";
import { bookProgress } from "../progress";
import { bookHue } from "../shelves";
import type { Spot } from "./drawing";
import { type Cloth, clothOf, type Look, shapeOf, thicknessOf } from "./look";
import type { Spread } from "./pages";
import { standInPages } from "./standIn";

/** A book, and how far someone is in it. */
export type OpenedBook = {
	bookId: string;
	title: string;
	chapters: number;
	sectionIndex: number;
	progress: number;
};

export type Setting = {
	isDay: boolean;
	hasOwnWords: boolean;
	width: number;
	height: number;
};

export type Scene = OpenedBook & Setting;

// Counts up when the drawing changes, so that kept pictures are drawn again.
const VERSION = 1;
const MOST_KEPT = 40;

const RIGHT_TO_LEFT = /[\u0590-\u08ff]/;

const paragraphsOf = async (bookId: string, sectionIndex: number) => {
	const section = await db.sections.get([bookId, sectionIndex]);
	return ((section?.blocks ?? []) as BlockPayload[])
		.filter((block) => block.kind !== "heading" && !block.table)
		.map(blockToText)
		.filter(Boolean);
};

/** The end of a chapter: the last paragraphs that fill about a page. */
const lastPage = (paragraphs: string[]) => {
	let length = 0;
	let start = paragraphs.length;
	while (start > 0 && length < 1100) {
		start--;
		length += paragraphs[start].length;
	}
	return paragraphs.slice(start);
};

/** The start of a chapter, no more than a page of it. */
const firstPage = (paragraphs: string[]) => {
	let length = 0;
	return paragraphs.filter((paragraph) => {
		const fits = length < 1500;
		length += paragraph.length;
		return fits;
	});
};

export const spreadOf = async (
	scene: Pick<Scene, "bookId" | "title" | "hasOwnWords">,
	sectionIndex: number,
	progress: number,
): Promise<Spread> => {
	const { bookId, title, hasOwnWords } = scene;
	const standIn = standInPages(sectionIndex);
	if (progress === 0) {
		// The first page, with nothing before it.
		return { title: "", chapter: title, left: [], right: standIn.right };
	}
	const chapter =
		(await db.sections.get([bookId, sectionIndex]))?.title ||
		`Chapter ${(sectionIndex + 1).toLocaleString()}`;
	if (hasOwnWords) {
		const right = await paragraphsOf(bookId, sectionIndex);
		const left =
			sectionIndex > 0 ? await paragraphsOf(bookId, sectionIndex - 1) : [];
		// Right to left would come out in the wrong order.
		if (right.length > 0 && !RIGHT_TO_LEFT.test(right.join(""))) {
			return {
				title,
				chapter,
				left: lastPage(left),
				right: firstPage(right),
			};
		}
	}
	return { title, chapter, ...standIn };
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
	return picture?.hasOwnWords === hasOwnWords ? picture : undefined;
};

export type Plan = Pick<
	LocalBookPicture,
	| "bookId"
	| "sky"
	| "shape"
	| "key"
	| "sectionIndex"
	| "progress"
	| "hasOwnWords"
> & { look: Look; spot: Spot };

export const planFor = async (scene: Scene): Promise<Plan> => {
	const { bookId, title, sectionIndex, isDay, hasOwnWords } = scene;
	const shape = shapeOf(scene.width, scene.height);
	// Small steps, so that the picture isn't drawn again for every page read.
	// Someone on the second chapter of a thousand has started, though.
	const progress =
		scene.progress > 0
			? Math.max(0.005, Math.round(scene.progress * 200) / 200)
			: 0;
	const [cloth, spread] = await Promise.all([
		clothFor(bookId, title),
		spreadOf(scene, sectionIndex, progress),
	]);
	const look = { isDay, shape, cloth, thickness: thicknessOf(scene.chapters) };
	return {
		bookId,
		sky: isDay ? "day" : "night",
		shape,
		key: JSON.stringify([VERSION, look, progress, spread]),
		sectionIndex,
		progress,
		hasOwnWords,
		look,
		spot: { progress, spread },
	};
};

export const pictureOf = (
	{ look: _look, spot: _spot, ...plan }: Plan,
	blob: Blob,
	{ width, height }: { width: number; height: number },
): LocalBookPicture => ({ ...plan, blob, width, height, drawnAt: Date.now() });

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
		progress: bookProgress(sectionIndex, place?.sectionFraction ?? 0, chapters),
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
