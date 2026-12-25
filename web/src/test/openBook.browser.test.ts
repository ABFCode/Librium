import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, deleteLocalBook } from "../lib/db";
import { drawAhead } from "../lib/openBook/ahead";
import { startDrawing } from "../lib/openBook/drawing";
import { setOwnWords } from "../lib/openBook/ownWords";
import {
	keptPicture,
	rememberOpenBook,
	rememberSize,
	type Scene,
	spreadOf,
} from "../lib/openBook/picture";
import { forgetPrints, readyPrint } from "../lib/openBook/prints";
import { createScene } from "../lib/openBook/scene";
import { resetStudio } from "../lib/openBook/studio";
import { setSkyChoice } from "../lib/sky";

const scene: Scene = {
	bookId: "book",
	title: "A Test",
	chapters: 100,
	sectionIndex: 10,
	progress: 0.1,
	isDay: true,
	hasOwnWords: false,
	width: 80,
	height: 40,
};
const at = (sectionIndex: number, blockIndex = 0, fraction = 0) => ({
	sectionIndex,
	blockIndex,
	fraction,
});
const paragraph = (text: string) => ({
	kind: "paragraph",
	inlines: [{ kind: "text", text }],
});

describe("open book in the library", () => {
	let host: HTMLElement;
	const onMissing = vi.fn();
	const scenes: ReturnType<typeof createScene>[] = [];
	const open = () => {
		const made = createScene(host, onMissing);
		scenes.push(made);
		return made;
	};
	const kept = () => db.bookPictures.toArray();
	// A kept picture, or the one being drawn.
	const onPage = () =>
		[...host.children].map((element) =>
			element.hasAttribute("data-live") ? "LIVE" : "PICTURE",
		);

	beforeEach(async () => {
		vi.stubEnv("VITE_SOFTWARE_BOOK", "true");
		localStorage.clear();
		await Promise.all(db.tables.map((table) => table.clear()));
		await db.books.put({
			bookId: "book",
			title: "A Test",
			sectionCount: 100,
			parserVersion: "1",
			addedAt: 1,
		});
		host = document.body.appendChild(document.createElement("div"));
	});
	afterEach(() => {
		for (const made of scenes.splice(0)) {
			made.dispose();
		}
		host.remove();
		setOwnWords(true);
		setSkyChoice("auto");
		resetStudio();
		forgetPrints();
		vi.unstubAllEnvs();
	});

	it("draws something on this machine's WebGL", async () => {
		const drawing = await startDrawing({ allowSoftware: true });
		if (!drawing) {
			throw new Error("not drawn");
		}
		drawing.resize(80, 40);
		const spread = await spreadOf(scene, at(10), 0.1);
		const blob = await drawing.picture(
			{
				isDay: true,
				shape: "wide",
				cloth: { hue: 200, saturation: 30, lightness: 25 },
				thickness: 0.4,
			},
			{ place: at(10), progress: 0.1, spread },
			new AbortController().signal,
		);
		const image = await createImageBitmap(blob as Blob);
		const pen = new OffscreenCanvas(80, 40).getContext("2d");
		pen?.drawImage(image, 0, 0);
		const pixels = pen?.getImageData(0, 0, 80, 40).data ?? [];
		// Paper is lighter than the table, and nothing is left black.
		expect(Math.max(...pixels.filter((_, i) => i % 4 === 0))).toBeGreaterThan(
			180,
		);
		expect(Math.min(...pixels.filter((_, i) => i % 4 === 0))).toBeLessThan(150);
		drawing.dispose();
	});

	it("draws a book once, and turns a page only after reading on", async () => {
		open().update(scene);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		await expect.poll(onPage).toEqual(["PICTURE"]);
		const [first] = await kept();

		// Another visit: the same picture, and nothing is drawn.
		scenes.pop()?.dispose();
		const again = open();
		onMissing.mockClear();
		again.update(scene);
		await expect.poll(onPage).toEqual(["PICTURE"]);
		expect(onMissing).not.toHaveBeenCalled();
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect((await kept())[0].drawnAt).toBe(first.drawnAt);

		let sawLeaf = false;
		const watch = new MutationObserver(() => {
			sawLeaf ||= onPage().includes("LIVE");
		});
		watch.observe(host, { childList: true });
		again.update({ ...scene, sectionIndex: 14, progress: 0.14 });
		await expect
			.poll(async () => (await kept())[0].sectionIndex, { timeout: 8000 })
			.toBe(14);
		await expect.poll(onPage).toEqual(["PICTURE"]);
		expect(sawLeaf).toBe(true);
		expect(await kept()).toHaveLength(1);
		watch.disconnect();
	}, 20_000);

	it("shows the last book before the library is there", async () => {
		const setting = { isDay: true, hasOwnWords: false, width: 80, height: 40 };
		open().guess(setting);
		await expect.poll(() => onMissing.mock.calls.length).toBe(1);
		scenes[0].update(scene);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		scenes.pop()?.dispose();
		rememberOpenBook("book");

		onMissing.mockClear();
		open().guess(setting);
		await expect.poll(onPage).toEqual(["PICTURE"]);
		expect(onMissing).not.toHaveBeenCalled();
	}, 15_000);

	it("draws books nobody has looked at, and shows them in the same moment", async () => {
		// One light is enough here.
		setSkyChoice("day");
		rememberSize({ width: 80, height: 40 });
		const own = { ...scene, hasOwnWords: true };
		drawAhead([own]);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		const [first] = await kept();
		expect(first).toMatchObject({ sky: "day", sectionIndex: 10 });

		// Read on since: it is brought up to date before anyone looks.
		drawAhead([{ ...own, sectionIndex: 20, progress: 0.2 }]);
		await expect
			.poll(async () => (await kept())[0].sectionIndex, { timeout: 8000 })
			.toBe(20);
		await expect.poll(() => readyPrint(first)?.drawnAt).not.toBe(first.drawnAt);

		// No waiting at all, not even for one frame.
		onMissing.mockClear();
		open().update({ ...own, sectionIndex: 20, progress: 0.2 });
		expect(onPage()).toEqual(["PICTURE"]);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(onPage()).toEqual(["PICTURE"]);
		expect(onMissing).not.toHaveBeenCalled();
	}, 30_000);

	it("turns no page when someone only picks another book", async () => {
		await db.books.put({
			bookId: "other",
			title: "Other",
			sectionCount: 100,
			parserVersion: "1",
			addedAt: 1,
		});
		const other = { ...scene, bookId: "other", title: "Other" };
		open().update(other);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		scenes.pop()?.dispose();

		const made = open();
		made.update(scene);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(2);
		let sawLeaf = false;
		const watch = new MutationObserver(() => {
			sawLeaf ||= onPage().includes("LIVE");
		});
		watch.observe(host, { childList: true });
		made.update({ ...other, sectionIndex: 30, progress: 0.3 });
		await expect
			.poll(
				async () =>
					(await kept()).find((it) => it.bookId === "other")?.sectionIndex,
				{ timeout: 8000 },
			)
			.toBe(30);
		await expect.poll(onPage).toEqual(["PICTURE"]);
		expect(sawLeaf).toBe(false);
		watch.disconnect();
	}, 30_000);

	it("keeps nothing for a book that is gone", async () => {
		open().update(scene);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		await deleteLocalBook("book");
		expect(await kept()).toHaveLength(0);
	}, 15_000);

	it("opens at the very place where someone stopped", async () => {
		const own = { ...scene, hasOwnWords: true };
		const save = (orderIndex: number, title: string, texts: string[]) =>
			db.sections.put({
				bookId: "book",
				orderIndex,
				title,
				depth: 0,
				blocks: [
					{ ...paragraph(title), kind: "heading" },
					...texts.map(paragraph),
				],
			});
		const long = Array.from({ length: 40 }, (_, i) =>
			`${i + 1}. `.padEnd(200, "word "),
		);
		await save(9, "Nine", ["The end of nine."]);
		await save(10, "Ten", long);

		// At the start: the last page of the chapter before, and the heading.
		expect(await spreadOf(own, at(10), 0.1)).toMatchObject({
			chapter: "Ten",
			starts: "right",
			left: ["The end of nine."],
			right: long.slice(0, 8),
		});
		// A page in, the chapter starts on the left and runs on.
		const early = await spreadOf(own, at(10, 7), 0.1);
		expect(early).toMatchObject({ starts: "left", right: [] });
		expect(early.left[0]).toBe(long[0]);
		// Further on: up to here on the left, from here on the right. The heading
		// is block 0, so block 21 is the 21st paragraph.
		const middle = await spreadOf(own, at(10, 21, 0.5), 0.1);
		expect(middle.starts).toBeNull();
		expect(middle.left.at(-2)).toBe(long[19]);
		expect(`${middle.left.at(-1)} ${middle.right[0]}`.trim()).toBe(
			long[20].trim(),
		);
		expect(middle.right[1]).toBe(long[21]);

		// At the very end the last page stays full, and nothing is lost between.
		const end = await spreadOf(own, at(10, 40, 1), 0.1);
		expect(end.right.length).toBeGreaterThan(4);
		expect(end.right.at(-1)?.trim()).toBe(long[39].trim());
		expect(end.left.at(-1)).toBe(long[39 - end.right.length]);

		// Another chapter isn't on this device: the stand-in.
		const away = await spreadOf(own, at(50), 0.5);
		expect(away).toMatchObject({ chapter: "Chapter 51", starts: "right" });
		expect(away.right.length).toBeGreaterThan(3);
	});

	it("hides the book's own words from one moment to the next", async () => {
		await db.sections.put({
			bookId: "book",
			orderIndex: 10,
			title: "Ten",
			depth: 0,
			blocks: [paragraph("Secret.")],
		});
		expect(JSON.stringify(await spreadOf(scene, at(10), 0.1))).not.toContain(
			"Secret",
		);
		const own = { ...scene, hasOwnWords: true };
		open().update(own);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		expect((await kept())[0].key).toContain("Secret");
		expect(await keptPicture("book", own)).toBeDefined();
		expect(await keptPicture("book", scene)).toBeUndefined();
		setOwnWords(false);
		await expect.poll(kept).toHaveLength(0);
	}, 15_000);

	it("turns a page within a chapter, too", async () => {
		await db.sections.put({
			bookId: "book",
			orderIndex: 10,
			title: "Ten",
			depth: 0,
			blocks: Array.from({ length: 60 }, (_, i) =>
				paragraph(`${i} `.repeat(90)),
			),
		});
		const stop = (blockIndex: number) =>
			db.progress.put({
				bookId: "book",
				sectionIndex: 10,
				blockIndex,
				blockOffset: 0,
				editedAt: 1,
				dirty: 0,
				syncedServerTime: 1,
			});
		const own = { ...scene, hasOwnWords: true };
		await stop(20);
		const made = open();
		made.update(own);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		await expect.poll(onPage).toEqual(["PICTURE"]);
		let sawLeaf = false;
		const watch = new MutationObserver(() => {
			sawLeaf ||= onPage().includes("LIVE");
		});
		watch.observe(host, { childList: true });
		await stop(40);
		made.update(own);
		await expect
			.poll(async () => (await kept())[0].place?.blockIndex, { timeout: 8000 })
			.toBe(40);
		expect(sawLeaf).toBe(true);
		watch.disconnect();
	}, 20_000);

	it("shows the chapter, not the title page, just after starting", async () => {
		open().update({ ...scene, sectionIndex: 1, progress: 0.001 });
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		const [picture] = await kept();
		expect(picture.progress).toBeGreaterThan(0);
		expect(picture.key).toContain("Chapter 2");
	}, 15_000);

	it("leaves the ready-made picture where it can't draw", async () => {
		vi.stubEnv("VITE_SOFTWARE_BOOK", "false");
		open().update(scene);
		await new Promise((resolve) => setTimeout(resolve, 800));
		expect(onMissing).toHaveBeenCalled();
		expect(onPage()).toEqual([]);
		expect(await kept()).toHaveLength(0);
	});
});
