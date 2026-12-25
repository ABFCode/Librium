import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, deleteLocalBook } from "../lib/db";
import { drawAhead } from "../lib/openBook/ahead";
import { startDrawing } from "../lib/openBook/drawing";
import { setOwnWords } from "../lib/openBook/ownWords";
import { type Scene, spreadOf } from "../lib/openBook/picture";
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
	const onPage = () => [...host.children].map((element) => element.tagName);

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
		setOwnWords(false);
		setSkyChoice("auto");
		resetStudio();
		vi.unstubAllEnvs();
	});

	it("draws something on this machine's WebGL", async () => {
		const drawing = await startDrawing({ allowSoftware: true });
		if (!drawing) {
			throw new Error("not drawn");
		}
		drawing.resize(80, 40);
		const spread = await spreadOf(scene, 10, 0.1);
		const blob = await drawing.picture(
			{
				isDay: true,
				shape: "wide",
				cloth: { hue: 200, saturation: 30, lightness: 25 },
				thickness: 0.4,
			},
			{ progress: 0.1, spread },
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
		await expect.poll(onPage).toEqual(["IMG"]);
		const [first] = await kept();

		// Another visit: the same picture, and nothing is drawn.
		scenes.pop()?.dispose();
		const again = open();
		onMissing.mockClear();
		again.update(scene);
		await expect.poll(onPage).toEqual(["IMG"]);
		expect(onMissing).not.toHaveBeenCalled();
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect((await kept())[0].drawnAt).toBe(first.drawnAt);

		let sawLeaf = false;
		const watch = new MutationObserver(() => {
			sawLeaf ||= onPage().includes("CANVAS");
		});
		watch.observe(host, { childList: true });
		again.update({ ...scene, sectionIndex: 14, progress: 0.14 });
		await expect
			.poll(async () => (await kept())[0].sectionIndex, { timeout: 8000 })
			.toBe(14);
		await expect.poll(onPage).toEqual(["IMG"]);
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

		onMissing.mockClear();
		open().guess(setting);
		await expect.poll(onPage).toEqual(["IMG"]);
		expect(onMissing).not.toHaveBeenCalled();
	}, 15_000);

	it("draws books nobody has looked at, but leaves a page to turn", async () => {
		// One light is enough here.
		setSkyChoice("day");
		const width = document.documentElement.clientWidth;
		const height = window.innerWidth < 820 ? 566 : 614;
		drawAhead([scene]);
		await expect.poll(kept, { timeout: 60_000 }).toHaveLength(1);
		const [first] = await kept();
		expect(first).toMatchObject({ sky: "day", sectionIndex: 10 });

		// Read on since: the old one stays, and there is nothing to draw.
		drawAhead([{ ...scene, sectionIndex: 20, progress: 0.2 }]);
		await new Promise((resolve) => setTimeout(resolve, 400));
		expect((await kept())[0].drawnAt).toBe(first.drawnAt);

		// Looking at it finds it at once.
		onMissing.mockClear();
		open().update({ ...scene, width, height });
		await expect.poll(onPage).toEqual(["IMG"]);
		expect(onMissing).not.toHaveBeenCalled();
	}, 90_000);

	it("keeps nothing for a book that is gone", async () => {
		open().update(scene);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		await deleteLocalBook("book");
		expect(await kept()).toHaveLength(0);
	}, 15_000);

	it("shows the book's own words only when asked, and forgets them after", async () => {
		await db.sections.bulkPut([
			{
				bookId: "book",
				orderIndex: 9,
				title: "Nine",
				depth: 0,
				blocks: [paragraph("Before.")],
			},
			{
				bookId: "book",
				orderIndex: 10,
				title: "Ten",
				depth: 0,
				blocks: [
					{ ...paragraph("Ten"), kind: "heading" },
					paragraph("Secret."),
				],
			},
		]);
		const plain = await spreadOf(scene, 10, 0.1);
		expect(plain.chapter).toBe("Ten");
		expect(JSON.stringify(plain)).not.toMatch(/Secret|Before/);

		const own = { ...scene, hasOwnWords: true };
		expect(await spreadOf(own, 10, 0.1)).toMatchObject({
			left: ["Before."],
			right: ["Secret."],
		});
		// A long chapter isn't kept whole.
		await db.sections.update(["book", 10], {
			blocks: Array.from({ length: 50 }, () => paragraph("x".repeat(400))),
		});
		expect((await spreadOf(own, 10, 0.1)).right).toHaveLength(4);
		// Not on this device: the stand-in again.
		expect((await spreadOf(own, 50, 0.5)).right).not.toHaveLength(0);

		setOwnWords(true);
		open().update(own);
		await expect.poll(kept, { timeout: 8000 }).toHaveLength(1);
		setOwnWords(false);
		await expect.poll(kept).toHaveLength(0);
	}, 15_000);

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
