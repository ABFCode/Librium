import { describe, expect, it } from "vitest";
import type { BlockPayload, InlinePayload } from "../lib/blockText";
import { languageOf, piecesOf, sayingAt, sayingsOf } from "../lib/sayings";
import { makeCleaner } from "../lib/textRules";

const text = (value: string, extra: Partial<InlinePayload> = {}) => ({
	kind: "text",
	text: value,
	...extra,
});
const paragraph = (...inlines: (InlinePayload | string)[]): BlockPayload => ({
	kind: "paragraph",
	inlines: inlines.map((one) => (typeof one === "string" ? text(one) : one)),
});
const pieces = (value: string, language = "en") =>
	piecesOf(value, language).map(({ from, to }) => value.slice(from, to));

describe("what is said in one breath", () => {
	it("is a sentence, and a very short one goes with the next", () => {
		expect(
			pieces(
				"“No.” She closed the old door behind her. Then it was quiet in there.",
			),
		).toEqual([
			"“No.” She closed the old door behind her. ",
			"Then it was quiet in there.",
		]);
	});

	it("ends at a comma when a sentence goes on for too long", () => {
		const long = `${"and it went on for quite a while, ".repeat(20)}until it ended.`;
		const parts = pieces(long);
		expect(parts.join("")).toBe(long);
		for (const part of parts) {
			expect(part.length).toBeLessThanOrEqual(240);
		}
		expect(parts[0]).toMatch(/, $/);
	});

	it("is found in writing without spaces", () => {
		expect(
			pieces(
				"天下大势，分久必合，合久必分，此乃天道也。他走了出去，再也没有回来过，谁也不知道为什么。",
				"zh",
			),
		).toHaveLength(2);
	});

	it("is nothing for signs alone", () => {
		expect(pieces("…… — !!!")).toEqual([]);
	});
});

describe("what is said of a chapter", () => {
	const chapter = (blocks: BlockPayload[], title = "Chapter 5: The Gate") =>
		sayingsOf({ title, blocks, language: "en" });

	it("is its name once, and then its text", () => {
		const said = chapter([
			{ kind: "heading", level: 1, inlines: [text("Chapter 5: The Gate")] },
			paragraph("Rain fell on the old gate all day."),
			paragraph("* * *"),
			paragraph(" "),
			paragraph("Nobody came to open it."),
		]);
		expect(said.map((one) => one.text)).toEqual([
			"Chapter 5. The Gate",
			"Rain fell on the old gate all day.",
			"Nobody came to open it.",
		]);
		expect(said.map((one) => one.block)).toEqual([0, 1, 4]);
	});

	it("leaves out note numbers and signs, and still knows its place", () => {
		const words = "He read *The Book* there.";
		const said = chapter([
			paragraph(
				"Lin",
				text("12", { sup: true }),
				" sat down on the stone. ",
				words,
			),
		]);
		const last = said.at(-1);
		expect(said.map((one) => one.text).join(" ")).toBe(
			"Chapter 5. The Gate Lin sat down on the stone. He read The Book there.",
		);
		const whole = `Lin12 sat down on the stone. ${words}`;
		expect(last && whole.slice(last.from, last.to)).toBe(words);
	});

	it("says corrected names, and not what is left out", () => {
		const { blocks } = makeCleaner([
			{ find: "Lin", replace: "Ryn", isLine: false, createdAt: 1 },
			{
				find: "Read it at example.com",
				replace: "",
				isLine: true,
				createdAt: 2,
			},
		]);
		expect(
			chapter(
				blocks([
					paragraph("Lin was here before all others."),
					paragraph("Read it at example.com"),
				]),
				"One",
			).map((one) => one.text),
		).toEqual(["One", "Ryn was here before all others."]);
	});

	it("says a table row by row", () => {
		const cell = (value: string) => ({ inlines: [text(value)] });
		const said = chapter([
			{
				kind: "table",
				table: {
					rows: [
						{ cells: [cell("Strength"), cell("12")] },
						{ cells: [cell("Agility"), cell("9")] },
					],
				},
			},
		]);
		expect(said.slice(1).map((one) => one.text)).toEqual([
			"Strength 12",
			"Agility 9",
		]);
	});

	it("begins at the table that someone is in", () => {
		const said = chapter([
			{
				kind: "table",
				table: { rows: [{ cells: [{ inlines: [text("Strength 12")] }] }] },
			},
			paragraph("After it comes a paragraph."),
		]);
		expect(said[sayingAt(said, { blockIndex: 0, offset: 7 })].text).toBe(
			"Strength 12",
		);
	});

	it("says what stands below a picture, not the picture's name", () => {
		const image = { kind: "image", alt: "Image00012" };
		const said = chapter([
			{ kind: "figure", figure: { images: [image], caption: [] } },
			{
				kind: "figure",
				figure: { images: [image], caption: [text("The old gate")] },
			},
		]);
		expect(said.slice(1).map((one) => one.text)).toEqual(["The old gate"]);
	});

	it("hides signs that nobody sees from the voice", () => {
		const said = chapter([
			paragraph("A won\u00adder\u00adful\u200b day it was for all of them."),
		]);
		expect(said.at(-1)?.text).toBe("A wonderful day it was for all of them.");
	});

	it("goes on where someone is", () => {
		const said = chapter([
			paragraph(
				"The first sentence is this one. The second sentence is that one.",
			),
			paragraph("And here is another paragraph."),
		]);
		expect(said[sayingAt(said, { blockIndex: 0, offset: 40 })].text).toBe(
			"The second sentence is that one.",
		);
		expect(said[sayingAt(said, { blockIndex: 1, offset: 0 })].block).toBe(1);
		expect(sayingAt(said, { blockIndex: 0, offset: 0 })).toBe(0);
		expect(sayingAt(said, { blockIndex: 9, offset: 0 })).toBe(said.length - 1);
	});
});

describe("the language to read in", () => {
	const english = "He went to the gate and saw that it was open. ".repeat(3);
	it.each([
		[english, "ko", "en"],
		[english, "fr", "en"],
		[english, undefined, "en"],
		[
			"Il est allé jusqu'à la porte et il a vu qu'elle était ouverte.",
			"fr-FR",
			"fr",
		],
		["그는 문으로 가서 그것이 열려 있는 것을 보았다.", "en", "ko"],
		["彼は門へ行き、それが開いているのを見た。", undefined, "ja"],
		["他走到门口，看见门开着。", "en", "zh"],
		["Он подошёл к воротам и увидел, что они открыты.", "en", "ru"],
	])("%s (%s) is %s", (words, said, language) => {
		expect(languageOf(words, said)).toBe(language);
	});
});
