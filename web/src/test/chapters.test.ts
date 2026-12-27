import { describe, expect, it } from "vitest";
import { nextChapter, openable } from "../lib/chapters";
import { parseEpubToPayload } from "../lib/epub";
import { payloadText } from "./corpusFixtures";
import { listedBook, NAMES, unlistedBook, unlistedText } from "./listedBook";

const read = (...args: Parameters<typeof listedBook>) =>
	readBytes(listedBook(...args));
const readBytes = (bytes: Uint8Array, known?: number) => {
	const payload = parseEpubToPayload(bytes, known);
	return {
		payload,
		titles: payload.sections.map((section) => section.title),
		// What each chapter holds, by its number.
		texts: payload.sections.map((section) =>
			payloadText({
				...payload,
				sectionBlocks: payload.sectionBlocks.filter(
					(blocks) => blocks.sectionOrderIndex === section.orderIndex,
				),
			}),
		),
	};
};

const cover = `<img src="dot.png" alt="Cover"/>`;
const chapter = (n: string) => `<h1>Chapter ${n}</h1><p>The text of ${n}.</p>`;

describe("chapters of a book", () => {
	it("finds them when the contents list names only the start", () => {
		const { titles, texts } = read(
			{
				cover,
				a: chapter("One"),
				b: chapter("Two"),
				c: chapter("Three"),
			},
			[["Start", "cover.xhtml"]],
		);
		expect(titles).toEqual(["Chapter One", "Chapter Two", "Chapter Three"]);
		expect(texts[2]).toContain("The text of Three.");
	});

	it("cuts a book by its files when nothing in it names a chapter", () => {
		const { titles, texts } = read(
			{ cover, a: "<p>First.</p>", b: "<p>Second.</p>", c: "<p>Third.</p>" },
			[["Start", "cover.xhtml"]],
		);
		expect(titles).toEqual(["Section 1", "Section 2", "Section 3"]);
		expect(texts[1]).toBe("Second.");
	});

	it("adds a file the list leaves out to the chapter before it", () => {
		const { titles, texts } = read(
			{
				a: chapter("One"),
				a2: "<p>More of One.</p>",
				b: chapter("Two"),
				notes: "<p>A note at the end.</p>",
			},
			[
				["One", "a.xhtml"],
				["Two", "b.xhtml"],
			],
		);
		expect(titles).toEqual(["One", "Two"]);
		expect(texts[0]).toContain("More of One.");
		expect(texts[1]).toContain("A note at the end.");
	});

	it("keeps the numbers of a good list, whatever comes before it", () => {
		const list: [string, string][] = [
			["One", "a.xhtml"],
			["Two", "b.xhtml"],
		];
		const pages = { a: chapter("One"), b: chapter("Two") };
		const picture = read({ cover, ...pages }, list);
		expect(picture.titles).toEqual(["One", "Two"]);
		expect(picture.payload.images).toHaveLength(0);

		const titlePage = read({ title: "<p>By A. Writer</p>", ...pages }, list);
		expect(titlePage.titles).toEqual(["One", "Two"]);
		expect(titlePage.texts[0]).toContain("By A. Writer");
	});

	it("keeps an entry for a page the book does not have", () => {
		const { titles, texts } = read({ a: chapter("One"), b: chapter("Two") }, [
			["Cover", "gone.xhtml"],
			["One", "a.xhtml"],
			["Two", "b.xhtml"],
		]);
		expect(titles).toEqual(["Cover", "One", "Two"]);
		expect(texts[0]).toBe("");
		expect(texts[1]).toContain("The text of One.");
	});

	it("reads words in angle brackets", () => {
		const { texts } = read(
			{ a: "<p>He opened <Glory of Heaven> again.</p>", b: chapter("Two") },
			[
				["One", "a.xhtml"],
				["Two", "b.xhtml"],
			],
		);
		expect(texts[0]).toContain("<Glory of Heaven>");
	});

	it("gives a text two entries share to the last of them", () => {
		const { payload, titles, texts } = read(
			{ a: chapter("One"), b: chapter("Two") },
			[
				["Part One", "a.xhtml"],
				["One", "a.xhtml"],
				["Two", "b.xhtml"],
			],
		);
		expect(titles).toEqual(["Part One", "One", "Two"]);
		expect(texts[0]).toBe("");
		expect(texts[1]).toContain("The text of One.");
		expect(payload.sections.map((s) => Boolean(s.isEmpty))).toEqual([
			true,
			false,
			false,
		]);
	});

	it("keeps pictures from before the first chapter, but no list of chapters", () => {
		const { payload, titles, texts } = read(
			{
				cover,
				plate: `<p><img src="map.png" alt="A map"/></p>`,
				list: `<ul>${["a", "b", "a", "b", "a"].map((n) => `<li><a href="${n}.xhtml">Chapter ${n}</a></li>`).join("")}</ul>`,
				a: chapter("One"),
				b: chapter("Two"),
			},
			[
				["One", "a.xhtml"],
				["Two", "b.xhtml"],
			],
		);
		expect(titles).toEqual(["One", "Two"]);
		expect(payload.sections[0].front).toBe(2);
		expect(texts[0]).toContain("A map");
		expect(texts[0]).not.toContain("Chapter a");
	});

	it("knows the paragraph a link leads to", () => {
		const { payload } = read(
			{
				a: `<h1>One</h1><p>Rain.<a href="b.xhtml#n2">2</a><a href="gone.xhtml">?</a></p>`,
				b: `<h1>Notes</h1><p id="n1">First.</p><p id="n2">Second.</p>`,
			},
			[
				["One", "a.xhtml"],
				["Notes", "b.xhtml"],
			],
		);
		const links = payload.sectionBlocks[0].blocks[1].inlines?.filter(
			(inline) => inline.kind === "link",
		);
		expect(links).toMatchObject([{ to: [1, 2] }, { href: "gone.xhtml" }]);
		expect(links?.[1]).not.toHaveProperty("to");
	});

	it("shortens a title that is a whole paragraph", () => {
		const { titles } = read({ a: chapter("One"), b: chapter("Two") }, [
			[`CHAPTER 1 ${"It rained all day. ".repeat(20)}`, "a.xhtml"],
			["Rain &amp;amp; Snow", "b.xhtml"],
		]);
		expect(titles[0]).toMatch(/^CHAPTER 1 It rained .{20,80}…$/);
		expect(titles[1]).toBe("Rain & Snow");
	});

	it("finds a picture by its name when the path to it is wrong", () => {
		const { payload } = read(
			{
				a: `<h1>One</h1><p><img src="pictures/map.png"/></p><p><img src="none.png"/></p>`,
				b: chapter("Two"),
			},
			[
				["One", "a.xhtml"],
				["Two", "b.xhtml"],
			],
		);
		expect(payload.images.map((image) => image.href)).toEqual([
			"pictures/map.png",
		]);
	});

	it("leaves a text with its first entry when another stands far from it", () => {
		const { payload, texts } = read({ a: chapter("One"), b: chapter("Two") }, [
			["One", "a.xhtml"],
			["", "a.xhtml"],
			["Two", "b.xhtml"],
			["Start reading", "a.xhtml"],
		]);
		expect(texts.map((text) => text.split("\n")[0])).toEqual([
			"Chapter One",
			"",
			"Chapter Two",
			"",
		]);
		const chapters = payload.sections;
		expect([0, 1, 2, 3].map((i) => openable(chapters, i))).toEqual([
			0, 0, 2, 0,
		]);
		expect(nextChapter(chapters, 0, 1)).toBe(2);
	});

	it("keeps the words around a list of chapters", () => {
		const { payload, texts } = read(
			{
				list: `<p>For my mother.</p><h2>Contents</h2><p><img src="map.png"/></p>${["a", "b", "a", "b", "a"].map((n) => `<p><a href="${n}.xhtml">Chapter ${n}</a>, 12</p>`).join("")}`,
				a: chapter("One"),
				b: chapter("Two"),
			},
			[
				["One", "a.xhtml"],
				["Two", "b.xhtml"],
			],
		);
		expect(texts[0]).toMatch(/^For my mother\./);
		expect(texts[0]).not.toMatch(/Contents|Chapter a/);
		expect(payload.images).toHaveLength(1);
	});

	it("stay as they were when places were saved, if more are found now", () => {
		const now = readBytes(unlistedBook());
		const before = readBytes(unlistedBook(), 3);
		expect(now.titles.length).toBeGreaterThanOrEqual(NAMES.length);
		expect(before.titles).toHaveLength(3);
		expect(before.texts.join("\n")).toBe(now.texts.join("\n"));
		// Each one has all of its file, as places in it count.
		expect(before.texts[1]).toContain(
			unlistedText[Math.ceil(unlistedText.length / 3) + 5].slice(3, 20),
		);
		// Read again, it is the same. A number that fits neither changes nothing.
		expect(readBytes(unlistedBook(), now.titles.length).titles).toEqual(
			now.titles,
		);
		expect(readBytes(unlistedBook(), 99).titles).toEqual(now.titles);
	});

	it("stay as they were when the contents list divided the book", () => {
		// Titles that a converter ran into the text, which are found now.
		const run = "One Two Three Four Five Six Seven Eight Nine Ten".split(" ");
		const text = run.flatMap((n) => [
			`<p>CHAPTER ${n.toUpperCase()} It was a cold morning, and nobody in the ${n} houses was up.</p>`,
			...Array.from(
				{ length: 60 },
				(_, k) =>
					`<p>${n} ${k}, ${"and it went on for a while ".repeat(9)}.</p>`,
			),
		]);
		const third = Math.ceil(text.length / 3);
		const bytes = listedBook(
			{
				cover,
				a: text.slice(0, third).join(""),
				b: text.slice(third, 2 * third).join(""),
				c: text.slice(2 * third).join(""),
			},
			[
				["Cover", "cover.xhtml"],
				["Text", "a.xhtml"],
			],
		);
		expect(readBytes(bytes).titles).toHaveLength(run.length);
		expect(readBytes(bytes, 2).titles).toEqual(["Cover", "Text"]);
	});

	it("stay as they were when a drawn cover had words", () => {
		const plain = (n: string) => `<p>${`The text of ${n}. `.repeat(400)}</p>`;
		const bytes = listedBook(
			{
				cover: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><title>The cover</title><image xlink:href="dot.png"/></svg>`,
				a: plain("one"),
				b: plain("two"),
				c: plain("three"),
			},
			[["Start", "cover.xhtml"]],
		);
		expect(readBytes(bytes).titles).toHaveLength(3);
		const before = readBytes(bytes, 4);
		expect(before.titles).toHaveLength(4);
		expect(before.texts[1]).toMatch(/^The text of one/);
	});

	it("shows a picture that stands in a drawing", () => {
		const { payload } = read(
			{
				a: `${chapter("One")}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="map.png"/></svg><p>After it.</p>`,
			},
			[["Chapter One", "a.xhtml"]],
		);
		const pictures = payload.sectionBlocks[0].blocks.flatMap((block) =>
			(block.inlines ?? []).filter(({ kind }) => kind === "image"),
		);
		expect(pictures.map(({ src }) => src)).toEqual(["map.png"]);
		expect(payload.images.map(({ href }) => href)).toContain("map.png");
	});
});
