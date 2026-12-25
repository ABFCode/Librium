// Keeps a book's own picture on the page. It is drawn once and kept on this
// device. When someone comes back having read on, a page turns, and only then
// is anything drawn live.
import { type BlockPayload, blockToText } from "../blockText";
import { db, type LocalBookPicture } from "../db";
import { bookHue } from "../shelves";
import type { Drawing, Spot } from "./drawing";
import { type Cloth, clothOf, type Look, shapeOf, thicknessOf } from "./look";
import type { Spread } from "./pages";
import { standInPages } from "./standIn";

export type Scene = {
	bookId: string;
	title: string;
	chapters: number;
	sectionIndex: number;
	progress: number;
	coverUrl?: string;
	isDay: boolean;
	hasOwnWords: boolean;
	width: number;
	height: number;
};

// Counts up when the drawing changes, so that kept pictures are drawn again.
const VERSION = 1;
const IDLE_MS = 8_000;
const MOST_KEPT = 40;
const FADE_MS = 450;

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

const clothFor = async (title: string, coverUrl?: string): Promise<Cloth> => {
	const plain = { hue: bookHue(title), saturation: 36, lightness: 27 };
	// Covers from elsewhere can't be read by a page.
	if (!coverUrl?.startsWith("blob:")) {
		return plain;
	}
	try {
		const cover = new Image();
		cover.src = coverUrl;
		await cover.decode();
		const pen = Object.assign(document.createElement("canvas"), {
			width: 24,
			height: 36,
		}).getContext("2d", { willReadFrequently: true });
		pen?.drawImage(cover, 0, 0, 24, 36);
		const pixels = pen?.getImageData(0, 0, 24, 36).data;
		return (pixels && clothOf(pixels)) ?? plain;
	} catch {
		return plain;
	}
};

const keep = async (picture: LocalBookPicture) => {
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

// Remembered until the page closes, so that a device that can't draw the book
// finds out only once.
let cannotDraw = false;

/** onMissing: there is no picture of this book, at least for a while. */
export const createScene = (
	host: HTMLElement,
	onMissing: () => void,
	allowSoftware = import.meta.env.VITE_SOFTWARE_BOOK === "true",
) => {
	let run: AbortController | null = null;
	let drawing: Promise<Drawing | null> | null = null;
	let idle = 0;
	// When the picture on the page was drawn.
	let shown = 0;

	const rest = () => {
		const finished = drawing;
		drawing = null;
		void finished?.then((it) => it?.dispose());
	};
	const getDrawing = async () => {
		window.clearTimeout(idle);
		if (cannotDraw) {
			return null;
		}
		drawing ??= import("./drawing")
			.then((module) => module.startDrawing({ allowSoftware }))
			.catch(() => null);
		const ready = await drawing;
		if (!ready) {
			cannotDraw = true;
		}
		return ready;
	};

	/** Fades a picture in over whatever is there. */
	const show = async (
		{ blob, drawnAt }: Pick<LocalBookPicture, "blob" | "drawnAt">,
		signal: AbortSignal,
	) => {
		if (shown === drawnAt) {
			return;
		}
		const image = new Image();
		const url = URL.createObjectURL(blob);
		image.alt = "";
		image.src = url;
		try {
			await image.decode();
		} catch {
			signal = AbortSignal.abort();
		}
		URL.revokeObjectURL(url);
		if (signal.aborted) {
			return;
		}
		shown = drawnAt;
		const before = [...host.children];
		host.append(image);
		await image.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: before.length > 0 ? FADE_MS : FADE_MS / 2,
			easing: "ease",
		}).finished;
		for (const element of before) {
			element.remove();
		}
	};
	const clear = async () => {
		onMissing();
		shown = 0;
		for (const element of [...host.children]) {
			await element.animate({ opacity: 0 }, FADE_MS / 2).finished;
			element.remove();
		}
	};

	const update = async (scene: Scene, signal: AbortSignal) => {
		const { bookId, sectionIndex, isDay, hasOwnWords, width, height } = scene;
		const shape = shapeOf(width, height);
		const sky = isDay ? "day" : "night";
		// Small steps, so that the picture isn't drawn again for every page read.
		// Someone on the second chapter of a thousand has started, though.
		const progress =
			scene.progress > 0
				? Math.max(0.005, Math.round(scene.progress * 200) / 200)
				: 0;
		const [kept, cloth, spread] = await Promise.all([
			db.bookPictures.get([bookId, sky, shape]),
			clothFor(scene.title, scene.coverUrl),
			spreadOf(scene, sectionIndex, progress),
		]);
		if (signal.aborted) {
			return;
		}
		const look: Look = {
			isDay,
			shape,
			cloth,
			thickness: thicknessOf(scene.chapters),
		};
		const key = JSON.stringify([VERSION, look, progress, spread]);
		const old = kept && kept.hasOwnWords === hasOwnWords ? kept : undefined;
		if (old) {
			await show(old, signal);
			if (signal.aborted || (old.key === key && fits(old, scene))) {
				return;
			}
		}

		if (!old) {
			onMissing();
		}
		// Nothing of this book to show yet: don't leave another one up for long.
		const wait = old ? 0 : window.setTimeout(clear, 1200);
		signal.addEventListener("abort", () => window.clearTimeout(wait));
		const draw = await getDrawing();
		if (signal.aborted) {
			return;
		}
		if (!draw) {
			window.clearTimeout(wait);
			await clear();
			return;
		}
		draw.resize(width, height);
		const spot: Spot = { progress, spread };
		const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
		if (
			old &&
			old.sectionIndex !== sectionIndex &&
			!isStill &&
			draw.canTurn() &&
			!document.hidden
		) {
			const from: Spot = {
				progress: old.progress,
				spread: await spreadOf(scene, old.sectionIndex, old.progress),
			};
			await draw.turn(look, from, spot, signal, () => {
				host.append(draw.canvas);
				draw.canvas.animate([{ opacity: 0 }, { opacity: 1 }], 200);
			});
		}
		const blob = signal.aborted ? null : await draw.picture(look, spot, signal);
		window.clearTimeout(wait);
		if (!blob || signal.aborted) {
			draw.canvas.remove();
			return;
		}
		const drawn = {
			bookId,
			sky,
			shape,
			key,
			sectionIndex,
			progress,
			hasOwnWords,
			blob,
			width: draw.canvas.width,
			height: draw.canvas.height,
			drawnAt: Date.now(),
		} satisfies LocalBookPicture;
		await keep(drawn);
		await show(drawn, signal);
	};

	return {
		update: (scene: Scene) => {
			run?.abort();
			const current = new AbortController();
			run = current;
			window.clearTimeout(idle);
			void update(scene, current.signal)
				.catch(() => {
					// The ready-made picture stays.
				})
				.finally(() => {
					if (run === current) {
						idle = window.setTimeout(rest, IDLE_MS);
					}
				});
		},
		dispose: () => {
			run?.abort();
			window.clearTimeout(idle);
			rest();
			host.replaceChildren();
		},
	};
};
