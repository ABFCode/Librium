import { describe, expect, it } from "vitest";
import type { BlockPayload } from "../lib/blockText";
import {
	asMarkdown,
	fileNameOf,
	findHighlight,
	partsOf,
	placeOf,
	shownText,
} from "../lib/highlights";
import { makeCleaner } from "../lib/textRules";

const paragraph = (...texts: string[]): BlockPayload => ({
	kind: "paragraph",
	inlines: texts.map((text) =>
		text === "PICTURE"
			? { kind: "image", src: "a.png" }
			: { kind: "text", text },
	),
});
const blocks = [
	paragraph("Rain fell on the old gate."),
	paragraph("Lin ", "PICTURE", "waited there with Lin the younger."),
	paragraph("Nobody came."),
];
const plain = makeCleaner([]);
const rule = (find: string, replace: string, isLine = false) => ({
	find,
	replace,
	isLine,
	createdAt: 1,
});

describe("a highlight", () => {
	it("keeps its place and its words, over several blocks", () => {
		const place = placeOf(blocks, plain, [
			{ block: 0, from: 17, to: 26 },
			{ block: 1, from: 0, to: 38 },
			{ block: 2, from: 0, to: 6 },
		]);
		expect(place).toEqual({
			fromBlock: 0,
			fromOffset: 17,
			toBlock: 2,
			toOffset: 6,
			before: "Rain fell on the ",
			after: " came.",
			text: "old gate.\nLin waited there with Lin the younger.\nNobody",
		});
		expect(place && partsOf(blocks, plain, place)).toEqual([
			{ block: 0, from: 17, to: 26 },
			{ block: 1, from: 0, to: 38 },
			{ block: 2, from: 0, to: 6 },
		]);
	});

	it("stays on its words when a correction moves them", () => {
		const cleaner = makeCleaner([rule("Lin", "Someone else")]);
		// "waited there", behind a name that is longer when it is shown.
		const shown = cleaner.text("Lin waited there");
		const from = shown.indexOf("waited");
		const place = placeOf(blocks, cleaner, [
			{ block: 1, from, to: from + "waited there".length },
		]);
		expect(place?.text).toBe("waited there");
		expect(place?.fromOffset).toBe(4);
		if (!place) {
			throw new Error("no place");
		}
		expect(partsOf(blocks, plain, place)).toEqual([
			{ block: 1, from: 4, to: 16 },
		]);
		expect(partsOf(blocks, cleaner, place)).toEqual([
			{ block: 1, from, to: from + 12 },
		]);
	});

	const placed = (from: BlockPayload[], block: number, words: string) => {
		const text = (from[block].inlines ?? []).map((run) => run.text).join("");
		const at = text.indexOf(words);
		const place = placeOf(from, plain, [
			{ block, from: at, to: at + words.length },
		]);
		if (!place) {
			throw new Error("no place");
		}
		return place;
	};
	const picture = paragraph("PICTURE");

	it("is found again when the book is cut otherwise", () => {
		const place = placeOf(blocks, plain, [
			{ block: 1, from: 22, to: 38 },
			{ block: 2, from: 0, to: 6 },
		]);
		if (!place) {
			throw new Error("no place");
		}
		expect(findHighlight([picture, picture, ...blocks], place)).toMatchObject({
			fromBlock: 3,
			toBlock: 4,
		});
		// Also when a blank line between them is there now, or no longer.
		const [first, second, third] = blocks;
		expect(
			findHighlight([picture, first, second, paragraph(" "), third], place),
		).toMatchObject({ fromBlock: 2, toBlock: 4 });
		expect(findHighlight(blocks.slice(0, 1), place)).toBeNull();
	});

	it("tells the words that were marked from the same ones nearby", () => {
		const names = [
			paragraph("There sat Lin and ate."),
			paragraph("Someone spoke of Lin, and Lin knew."),
			paragraph("Then Lin left."),
		];
		const place = placed(names, 1, "Lin,");
		const only = { ...place, text: "Lin", toOffset: place.toOffset - 1 };
		expect(findHighlight([picture, ...names], only)).toEqual({
			fromBlock: 2,
			fromOffset: 17,
			toBlock: 2,
			toOffset: 20,
		});
		// Not a part of another word.
		expect(
			findHighlight(
				[paragraph("Therefore he went.")],
				placed([paragraph("And he sat.")], 0, "he"),
			),
		).toMatchObject({ fromOffset: 10, toOffset: 12 });
	});

	it("checks both directions and lets fuller context outweigh a nearer match", () => {
		const original = paragraph("A (star) at dawn.");
		const place = placed([picture, picture, original], 2, "(star)");
		expect(
			findHighlight(
				[original, paragraph("B (star) at dusk."), picture, picture, original],
				place,
			)?.fromBlock,
		).toBe(0);
		expect(
			findHighlight(
				[picture, paragraph("B (star) at dusk."), picture, picture, original],
				place,
			)?.fromBlock,
		).toBe(4);
	});

	it("is found over a line break and other spaces", () => {
		const poem = [paragraph("Rain,\nmore rain", " and wind.")];
		const place = placed(poem, 0, "more rain and");
		const over = { ...place, ...placed(poem, 0, "Rain,\nmore rain") };
		expect(over.text).toBe("Rain, more rain");
		expect(
			findHighlight(
				[picture, paragraph("Rain,\u00a0more  rain and wind.")],
				over,
			),
		).toEqual({ fromBlock: 1, fromOffset: 0, toBlock: 1, toOffset: 16 });
	});

	it("shows its words corrected, and leaves out what is left out", () => {
		const cleaner = makeCleaner([
			rule("gate", "door"),
			rule("Read it at example.com", "", true),
		]);
		expect(
			shownText(
				{ text: "the gate\nRead it at example.com\n\nopened" },
				cleaner,
			),
		).toBe("the door\nopened");
		// A part of a longer line is not left out with the line.
		expect(shownText({ text: "Read it at example.com" }, cleaner)).not.toBe("");
	});
});

describe("the file with highlights", () => {
	it("is in chapters, with notes under the words", () => {
		expect(
			asMarkdown({ title: "A *Star*", author: "Someone" }, [
				{
					chapter: "One",
					chapterId: 0,
					text: "First line\n2. Second",
					note: " Why? \n# Not a heading\n- a list",
				},
				{ chapter: "One", chapterId: 0, text: "---" },
				{ chapter: "One", chapterId: 1, text: "Fourth" },
			]),
		).toBe(
			[
				"# A \\*Star\\*",
				"Someone",
				"## One",
				"> First line\n>\n> 2\\. Second",
				"Why? \n\\# Not a heading\n- a list",
				"> \\---",
				"## One",
				"> Fourth\n",
			].join("\n\n"),
		);
	});

	it("has a name that every system takes", () => {
		expect(fileNameOf('What: a/b "c"?')).toBe("What a b c highlights.md");
	});
});
