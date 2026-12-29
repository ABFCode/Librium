import { describe, expect, it } from "vitest";
import { isOrnament, readBlankLines } from "../lib/blankLines";
import type { BlockPayload } from "../lib/blockText";
import { inParagraphs } from "../lib/paragraphs";
import type { Block, Inline } from "../lib/spineBook";

const text = (value: string): Inline => ({ kind: "text", text: value });
const paragraph = (...inlines: Inline[]): Block => ({
	kind: "paragraph",
	inlines,
	anchors: ["here"],
});
const br = text("\n");
const words = (blocks: Block[]) =>
	blocks.map((block) => block.inlines?.map((inline) => inline.text).join(""));

describe("inParagraphs", () => {
	it("cuts a chapter in one paragraph where it was meant to be cut", () => {
		const cut = inParagraphs(
			paragraph(br, br, text("One."), br, br, text(" "), br, text("Two."), br),
		);
		expect(words(cut)).toEqual(["One.", "Two."]);
		// A link to the paragraph leads to its beginning.
		expect(cut.map((block) => block.anchors)).toEqual([["here"], undefined]);
	});

	it("leaves the lines of a poem together", () => {
		expect(
			words(inParagraphs(paragraph(text("Rain,"), br, text("more rain.")))),
		).toEqual(["Rain,\nmore rain."]);
	});

	it("leaves out what a translator noted before a title", () => {
		expect(
			words(
				inParagraphs(paragraph(text("<chapter> Rain (3)"), text(" <rain>"))),
			),
		).toEqual(["Rain (3) <rain>"]);
		expect(words(inParagraphs(paragraph(text("<episode> Rain?"))))).toEqual([
			"Rain?",
		]);
	});

	it("keeps a skill, or whatever else stands in such signs", () => {
		for (const line of [
			"<Chapter of Rain> was cast.",
			"<Episode> was the name of the skill.",
		]) {
			expect(words(inParagraphs(paragraph(text(line))))).toEqual([line]);
		}
		const within = paragraph(
			text("He opened "),
			{ ...text("<Chapter> of Ash"), emph: true },
			text(" again"),
		);
		expect(words(inParagraphs(within))).toEqual([
			"He opened <Chapter> of Ash again",
		]);
	});

	it("keeps styles, pictures and blank lines", () => {
		const styled = paragraph({ ...text("One."), emph: true }, br, br, {
			kind: "image",
			src: "a.png",
		});
		expect(inParagraphs(styled).map((block) => block.inlines)).toEqual([
			[{ ...text("One."), emph: true }],
			[{ kind: "image", src: "a.png" }],
		]);
		const blank = paragraph(text("\u00a0"));
		expect(inParagraphs(blank)).toEqual([blank]);
	});

	it("reads markup that was left in the words, but not in code", () => {
		expect(
			words(inParagraphs(paragraph(text("Salt &amp; ash<br />&nbsp;ends")))),
		).toEqual(["Salt & ash\n\u00a0ends"]);
		const [heading] = inParagraphs({
			...paragraph(br, text("19&amp;nbsp;Rain")),
			kind: "heading",
		});
		expect(words([heading])).toEqual(["19\u00a0Rain"]);
		const code = paragraph({ ...text("&amp;"), code: true });
		expect(words(inParagraphs(code))).toEqual(["&amp;"]);
	});

	it("reads the stars of Markdown as bold and italic", () => {
		const styles = (value: string) =>
			inParagraphs(paragraph(text(value)))[0].inlines?.map(
				({ text: part, strong, emph }) =>
					`${strong ? "b" : ""}${emph ? "i" : ""}:${part}`,
			);
		expect(styles("**Name:** the *Guild Master*, no less")).toEqual([
			"b:Name:",
			": the ",
			"i:Guild Master",
			":, no less",
		]);
		expect(styles("***Both***")).toEqual(["bi:Both"]);
		expect(styles("f*ck it, *now*")).toEqual([":f*ck it, ", "i:now"]);
		for (const plain of [
			"* * *",
			"***",
			"5 * 3 * 2",
			"2*3*4",
			"* A note.",
			"word*",
			"What the f*ck is this sh*t?",
			"F**k you, you piece of s**t!",
		]) {
			expect(styles(plain)).toEqual([`:${plain}`]);
		}
	});

	it("takes away spaces that were there to indent", () => {
		expect(
			words(inParagraphs(paragraph(text("\u3000\u3000下雨了。")))),
		).toEqual(["下雨了。"]);
	});
});

const line = (value: string): BlockPayload => ({
	kind: "paragraph",
	inlines: [{ kind: "text", text: value }],
});
const pausesIn = (blocks: BlockPayload[]) => {
	const { hasPause } = readBlankLines(blocks);
	return blocks.flatMap((_, i) => (hasPause(i) ? [i] : []));
};

describe("blank lines", () => {
	const gap = line("\u00a0");
	it("are a pause between two scenes when there are few", () => {
		const blocks = [
			gap,
			line("a"),
			line("b"),
			gap,
			gap,
			line("c"),
			line(""),
			line("d"),
		];
		// Not above the first, nor where a browser would leave no room.
		expect(pausesIn(blocks)).toEqual([5]);
		expect([...readBlankLines(blocks).blank]).toEqual([0, 3, 4, 6]);
	});

	it("mean nothing between all paragraphs, unless there are more", () => {
		const blocks = Array.from("abcdefgh").flatMap((sign) => [line(sign), gap]);
		blocks.push(gap, gap, line("later"));
		expect(pausesIn(blocks)).toEqual([18]);
	});
});

describe("isOrnament", () => {
	it.each(["***", "* * *", "◇◆◇", "———", "#"])("%s", (value) => {
		expect(isOrnament(line(value))).toBe(true);
	});
	it.each(["……", "—", "?!", "* note", ""])("not %s", (value) => {
		expect(isOrnament(line(value))).toBe(false);
	});
});
