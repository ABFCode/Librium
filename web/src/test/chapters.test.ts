import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { nextChapter, openable } from "../lib/chapters";
import { parseEpubToPayload } from "../lib/epub";
import { DOT_PNG, payloadText } from "./corpusFixtures";

const page = (body: string) =>
	strToU8(
		`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Page</title></head><body>${body}</body></html>`,
	);

/** A book of these pages, in order, with this contents list. */
const book = (pages: Record<string, string>, list: [string, string][]) => {
	const names = Object.keys(pages);
	return zipSync({
		mimetype: [strToU8("application/epub+zip"), { level: 0 }],
		"META-INF/container.xml": strToU8(
			`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
		),
		"content.opf": strToU8(
			`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:chapters</dc:identifier><dc:title>Chapters</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="dot" href="dot.png" media-type="image/png" properties="cover-image"/><item id="map" href="map.png" media-type="image/png"/>${names.map((n) => `<item id="${n}" href="${n}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${names.map((n) => `<itemref idref="${n}"/>`).join("")}</spine></package>`,
		),
		"nav.xhtml": strToU8(
			`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${list.map(([label, href]) => `<li><a href="${href}">${label}</a></li>`).join("")}</ol></nav></body></html>`,
		),
		"dot.png": DOT_PNG,
		"map.png": DOT_PNG,
		...Object.fromEntries(
			names.map((n) => [`${n}.xhtml`, page(pages[n])] as const),
		),
	});
};

const read = (...args: Parameters<typeof book>) => {
	const payload = parseEpubToPayload(book(...args));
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
});
