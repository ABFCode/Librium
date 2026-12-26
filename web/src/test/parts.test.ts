import { describe, expect, it } from "vitest";
import { buildEpub } from "../../e2e/fixtureEpub";
import type { BlockPayload } from "../lib/blockText";
import { asChapters, chapterAt, chapterKey } from "../lib/chapters";
import { parseEpubToPayload } from "../lib/epub";
import { findParts } from "../lib/parts";
import { pagesAround, sheetAt, sheetsOf } from "../lib/sheets";

const line = (text: string, more: Partial<BlockPayload> = {}) => ({
	kind: "paragraph",
	inlines: [{ kind: "text", text }],
	...more,
});
const story = (count = 20) =>
	Array.from({ length: count }, () =>
		line("Rain fell on the hills. ".repeat(40)),
	);
/** Chapters of about 19,000 letters each, under these lines. */
const book = (...names: string[]) =>
	names.flatMap((name) => [line(name), ...story()]);
const titles = (blocks: BlockPayload[], found = [] as never[]) =>
	findParts(blocks, found).map(({ title }) => title);

describe("chapters within one entry of the list", () => {
	it("finds lines that count up, however a book writes them", () => {
		for (const names of [
			["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4"],
			["CHAPTER ONE", "CHAPTER TWO", "CHAPTERTHREE", "CHAPTER FOUR"],
			["Chapter IX", "Chapter X", "Chapter XI", "Chapter XII"],
			["19. Burning", "20. New", "21. First Hunt", "22. Promised"],
			[
				"Chapter Eighty-Nine",
				"Chapter Ninety",
				"Chapter Ninety-One",
				"Epilogue",
			],
			["第1章 雨", "第2章 雪", "第3章 風", "第4章 月"],
		]) {
			expect(titles(book(...names))).toEqual(names);
		}
	});

	it("takes the name on the line below", () => {
		const blocks = ["13", "14", "15", "16"].flatMap((n) => [
			line(`Chapter ${n}`, { align: "right" }),
			line(`The Fall ${n}`, { align: "center" }),
			...story(),
		]);
		expect(titles(blocks)[0]).toBe("Chapter 13: The Fall 13");
	});

	it("reads a number beside a second one", () => {
		const blocks = [167, 168, 169].flatMap((n, i) => [
			{
				kind: "paragraph",
				inlines: [
					{ kind: "text", text: `Chapter ${n}` },
					{ kind: "text", text: `16.${i + 1}` },
				],
			},
			...story(30),
		]);
		expect(titles(blocks)).toEqual([
			"Chapter 167 16.1",
			"Chapter 168 16.2",
			"Chapter 169 16.3",
		]);
	});

	it("knows a chapter by its line when the text goes on after it", () => {
		const blocks = ["Nine", "Ten", "Eleven"].flatMap((n) => [
			line(`Chapter ${n} THE rider lay ${"across the hot sand ".repeat(20)}.`),
			...story(30),
		]);
		expect(titles(blocks)).toEqual([
			"Chapter Nine",
			"Chapter Ten",
			"Chapter Eleven",
		]);
	});

	it("leaves alone what is one chapter", () => {
		// Short, however many lines it has.
		expect(
			titles(["1", "2", "3"].flatMap((n) => [line(n), ...story(4)])),
		).toEqual([]);
		// Its scenes are numbered.
		expect(titles(book("1", "2", "3", "4"))).toEqual([]);
		// Page numbers, and years.
		const pages = Array.from({ length: 90 }, (_, i) => [
			line(String(210 + i)),
			...story(3),
		]).flat();
		expect(titles(pages)).toEqual([]);
		// A list of chapters is not the chapters.
		expect(
			titles([
				...["Chapter 1", "Chapter 2", "Chapter 3"].map((n) => line(n)),
				...story(90),
			]),
		).toEqual([]);
		// Numbers in the middle of the story.
		expect(
			titles([
				...story(30),
				line("“Three!”"),
				...story(30),
				line("Part of him wanted to go."),
				...story(30),
			]),
		).toEqual([]);
	});

	it("prefers chapters to the numbered scenes in them", () => {
		const names = Array.from({ length: 8 }, (_, i) => `Chapter ${i + 1}`);
		const blocks = names.flatMap((name) => [
			line(name),
			...["1", "2", "3", "4"].flatMap((n) => [line(n), ...story(10)]),
		]);
		expect(titles(blocks)).toEqual(names);
	});

	it("counts past a hundred", () => {
		const names = [
			"Ninety-Nine",
			"One Hundred",
			"One Hundred and One",
			"One Hundred Two",
		].map((n) => `Chapter ${n}`);
		expect(titles(book(...names))).toEqual(names);
	});

	it("goes by what the book links to when lines say nothing", () => {
		const blocks = story(100);
		const found = [0, 25, 50, 75].map((from) => ({
			title: `Tale ${from}`,
			from,
		}));
		expect(findParts(blocks, [found])).toEqual(found);
	});
});

describe("the list of chapters", () => {
	const chapters = asChapters([
		{ title: "Cover", orderIndex: 0, isEmpty: true, sameAs: 1 },
		{
			title: "Part One",
			orderIndex: 1,
			parts: [
				{ title: "Chapter 1", from: 0 },
				{ title: "Chapter 2", from: 40 },
			],
		},
		{
			title: "Part Two",
			orderIndex: 2,
			front: 3,
			parts: [{ title: "Chapter 3", from: 9 }],
		},
		{ title: "Afterword", orderIndex: 3 },
	]);

	it("has each of them, and the name above them", () => {
		expect(chapters.map(({ title }) => title)).toEqual([
			"Cover",
			"Part One",
			"Chapter 1",
			"Chapter 2",
			"Part Two",
			"Chapter 3",
			"Afterword",
		]);
		expect(new Set(chapters.map((c) => chapterKey("b", c))).size).toBe(7);
		expect(chapters[4]).toMatchObject({ from: 0, to: 9, front: 3 });
	});

	it("knows which one a saved place is in", () => {
		const at = (section: number, block?: number) =>
			chapters[chapterAt(chapters, section, block)]?.title;
		expect(at(0)).toBe("Chapter 1");
		expect(at(1)).toBe("Chapter 1");
		expect(at(1, 39)).toBe("Chapter 1");
		expect(at(1, 40)).toBe("Chapter 2");
		expect(at(1, 4000)).toBe("Chapter 2");
		expect(at(2, 8)).toBe("Part Two");
		expect(at(3, 5)).toBe("Afterword");
		expect(at(9)).toBeUndefined();
		expect(chapterAt([], 0)).toBe(-1);
	});

	it("is found in a file with one entry in its contents", () => {
		const body = book("Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4")
			.map(({ inlines }) => `<p>${inlines[0].text}</p>`)
			.join("");
		const { sections } = parseEpubToPayload(
			buildEpub("One File", [["a", "The Whole Book", body]]),
		);
		expect(sections).toHaveLength(1);
		expect(asChapters(sections).map(({ title }) => title)).toEqual([
			"The Whole Book",
			"Chapter 1",
			"Chapter 2",
			"Chapter 3",
			"Chapter 4",
		]);
	});
});

describe("links within a book", () => {
	const linked = (names: string[], texts = names) => {
		const list = names.map((n, i) => `<p><a href="b.xhtml#p${i}">${n}</a></p>`);
		const body = texts.map(
			(n, i) =>
				`<p id="p${i}">${n}</p>${"<p>Rain fell on the hills. </p>".replace("Rain", "Rain ".repeat(150)).repeat(25)}`,
		);
		const { sections } = parseEpubToPayload(
			buildEpub("Links", [
				["a", "Lists", list.join("")],
				["b", "The Book", body.join("")],
			]),
		);
		return sections.at(-1)?.parts?.map(({ title }) => title);
	};

	it("lead to chapters", () => {
		const names = ["The Rain", "The Snow", "The Wind", "The Sun", "The Moon"];
		expect(linked(names)).toEqual(names);
	});

	it("but not from a list of figures or an index", () => {
		const maps = [1, 2, 3, 4, 5].map((n) => `Figure 1.${n} A map`);
		expect(linked(maps)).toBeUndefined();
		const pages = ["12", "48", "97", "130", "201"];
		const texts = pages.map((n) => `Someone went home in the rain, ${n}`);
		expect(linked(pages, texts)).toBeUndefined();
	});
});

describe("a long chapter in pieces", () => {
	const cut = (blocks: BlockPayload[], pauses: number[] = []) =>
		sheetsOf(blocks, { from: 0, to: blocks.length }, (i) => pauses.includes(i));

	it("is one piece as long as it is not very long", () => {
		expect(cut(story(150)).starts).toEqual([0]);
	});

	it("has every block once, in pieces of a similar size", () => {
		const { starts, sizes } = cut(story(400));
		expect(starts.length).toBeGreaterThan(5);
		expect(starts).toEqual([...starts].sort((a, b) => a - b));
		expect(sizes.reduce((a, b) => a + b)).toBe(400 * 959);
		expect(Math.max(...sizes)).toBeLessThan(70_000);
	});

	it("breaks between scenes, and not in a list or below a heading", () => {
		const blocks: BlockPayload[] = story(400);
		expect(cut(blocks, [45]).starts[1]).toBe(45);
		const list = blocks.map((block, i) =>
			i > 30 && i < 90 ? { ...block, kind: "list_item" } : block,
		);
		expect(cut(list).starts[1]).toBe(90);
		blocks[62] = line("A Heading", { kind: "heading" });
		expect(cut(blocks).starts[1]).toBe(62);
	});

	it("leaves what is above the title in one piece", () => {
		const blocks = story(400);
		const range = { from: 0, to: 400, whole: 100 };
		expect(sheetsOf(blocks, range, () => false).starts[1]).toBe(101);
	});

	it("finds the piece of a block, and counts the pages around it", () => {
		const sheets = { starts: [10, 60, 120], sizes: [50_000, 50_000, 25_000] };
		expect([0, 10, 59, 60, 5000].map((b) => sheetAt(sheets, b))).toEqual([
			0, 0, 0, 1, 2,
		]);
		const counts: number[] = [];
		counts[1] = 25;
		const known = { layout: "", counts, rate: 25 / 50_000 };
		expect(pagesAround(sheets, known, 1)).toEqual({
			before: 25,
			all: 63,
			isGuess: true,
		});
	});
});
