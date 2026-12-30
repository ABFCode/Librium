import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildEpub } from "../../e2e/fixtureEpub";
import { parseEpubToPayload } from "../lib/epub";
import { readBook } from "../lib/spineBook";

// Saved places, bookmarks and highlights are numbers of blocks. A version of spine
// that gives a book another shape must not change them.

const pages = [
	[
		"a",
		"One",
		`<p id="start">First <em>and</em> <strong>last</strong>.<br/>A new line.</p>
		<ol start="3"><li>Three<p>More of three.</p></li><li id="four"><p>Four</p>
			<ul><li>Within</li></ul></li></ol>
		<blockquote id="said"><p>Said.</p><blockquote><p>Said by another.</p></blockquote></blockquote>
		<table><caption>Names</caption><tr><th>Name</th><td colspan="2"><p>Ann</p><p>Bo</p></td></tr></table>
		<hr/><pre>  as  it is</pre>
		<p>See <a href="b.xhtml#there">there</a> or <a href="https://librium.dev/">the web</a>.</p>
		<p id="end"></p>`,
	],
	["b", "Two", `<p>Before.</p><p>In <span id="there">the middle</span>.</p>`],
] as const;
const file = (list?: [string, string][]) =>
	new Uint8Array(
		buildEpub(
			"Numbers",
			pages.map(([id, name, body]) => [id, name, body]),
			list,
		),
	);

describe("a book as Librium stores it", () => {
	const book = readBook(file());
	const shape = book
		.blocks(0)
		.map(({ kind, level, listIndex, inlines }) => [
			kind,
			level ?? listIndex,
			inlines?.map(({ text }) => text).join(""),
		]);

	it("has its blocks in one row", () => {
		expect(shape).toEqual([
			["heading", 1, "One"],
			["paragraph", undefined, "First and last.\nA new line."],
			["list_item", 1, "Three"],
			["paragraph", undefined, "More of three."],
			["list_item", 1, "Four"],
			["list_item", 2, "Within"],
			["blockquote", 1, "Said."],
			["blockquote", 2, "Said by another."],
			["table", undefined, "Names"],
			["hr", undefined, undefined],
			["pre", undefined, "  as  it is"],
			["paragraph", undefined, "See there or the web."],
			["paragraph", undefined, ""],
		]);
		const items = book.blocks(0).filter(({ kind }) => kind === "list_item");
		expect(items.map(({ listIndex }) => listIndex)).toEqual([3, 4, undefined]);
	});

	it("keeps a line break and each look by itself", () => {
		expect(book.blocks(0)[1].inlines).toEqual([
			{ kind: "text", text: "First " },
			{ kind: "text", text: "and", emph: true },
			{ kind: "text", text: " " },
			{ kind: "text", text: "last", strong: true },
			{ kind: "text", text: "." },
			{ kind: "text", text: "\n" },
			{ kind: "text", text: "A new line." },
		]);
	});

	it("has the words of a cell in one line", () => {
		const [row] = book.blocks(0)[8].table?.rows ?? [];
		expect(row.cells).toMatchObject([
			{ header: true, inlines: [{ text: "Name" }] },
			{
				colspan: 2,
				inlines: [{ text: "Ann" }, { text: "\n" }, { text: "Bo" }],
			},
		]);
	});

	it.each([
		["OEBPS/b.xhtml", 1, 0],
		["OEBPS/b.xhtml#there", 1, 2],
		["OEBPS/b.xhtml#nowhere", 1, 0],
		["OEBPS/a.xhtml#four", 0, 4],
		["OEBPS/a.xhtml#said", 0, 6],
		// Nothing stands there, and it still belongs to this page.
		["OEBPS/a.xhtml#end", 0, 12],
	])("finds where %s leads", (href, spineIndex, blockIndex) => {
		expect(book.resolve(href)).toEqual({ spineIndex, blockIndex });
	});

	it("gives the sign of an item to what it begins with, and to nothing else", () => {
		const kindsOf = (body: string) => {
			const epub = buildEpub("Lists", [["a", "One", body]]);
			const { sectionBlocks } = parseEpubToPayload(new Uint8Array(epub));
			return sectionBlocks[0].blocks.slice(1).map(({ kind }) => kind);
		};
		expect(kindsOf("<ul><p>Before</p><li>One</li></ul>")).toEqual([
			"paragraph",
			"list_item",
		]);
		expect(kindsOf("<ol><li><h3>T</h3>a<br/><br/>b</li></ol>")).toEqual([
			"heading",
			"paragraph",
			"paragraph",
		]);
		expect(kindsOf('<ol start="0"><li>None<br/><br/>yet</li></ol>')).toEqual([
			"list_item",
		]);
		expect(
			kindsOf("<ul><li><blockquote><p>Q</p></blockquote></li></ul>"),
		).toEqual(["blockquote"]);
	});

	it("finds the first of a page that is in the book twice", () => {
		const files = unzipSync(file());
		const opf = strFromU8(files["OEBPS/content.opf"]).replace(
			"</spine>",
			'<itemref idref="a"/></spine>',
		);
		const twice = readBook(
			zipSync({ ...files, "OEBPS/content.opf": strToU8(opf) }),
		);
		expect(twice.pageCount).toBe(3);
		expect(twice.resolve("OEBPS/a.xhtml")?.spineIndex).toBe(0);
	});

	it("refuses a book that is cut off", () => {
		const whole = file();
		expect(() =>
			parseEpubToPayload(whole.subarray(0, whole.length * 0.6)),
		).toThrow("cut off");
	});

	it("refuses a complete ZIP with a missing page in the reading order", () => {
		const files = unzipSync(file());
		delete files["OEBPS/b.xhtml"];
		expect(() => parseEpubToPayload(zipSync(files))).toThrow("missing pages");
	});

	it("still counts a heading that is a picture when places were saved so", () => {
		const epub = new Uint8Array(
			buildEpub(
				"Pictures",
				[["a", "One", "<p>1</p><h1><img src='b.png' alt=''/></h1><p>2</p>"]],
				[],
			),
		);
		expect(parseEpubToPayload(epub, 2).sections).toHaveLength(2);
	});

	it("knows no place outside of the book", () => {
		expect(book.resolve("OEBPS/c.xhtml")).toBeUndefined();
		expect(book.resolve("https://librium.dev/")).toBeUndefined();
	});

	it("tells a link where it leads by chapter and block", () => {
		const { sections, sectionBlocks } = parseEpubToPayload(file());
		expect(sections.map(({ title }) => title)).toEqual(["One", "Two"]);
		const links = sectionBlocks[0].blocks
			.flatMap(({ inlines = [] }) => inlines)
			.filter(({ kind }) => kind === "link");
		expect(links.map(({ to }) => to)).toEqual([[1, 2], undefined]);
	});

	it("cuts chapters where the list says, in the middle of a page as well", () => {
		const { sections, sectionBlocks } = parseEpubToPayload(
			file([
				["a", "One"],
				["a.xhtml#said", "What was said"],
				["b", "Two"],
			]),
		);
		expect(sections.map(({ title }) => title)).toEqual([
			"One",
			"What was said",
			"Two",
		]);
		expect(sectionBlocks.map(({ blocks }) => blocks.length)).toEqual([6, 7, 3]);
	});
});
