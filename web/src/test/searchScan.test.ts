import { describe, expect, it } from "vitest";
import { type SectionText, searchBook } from "../lib/searchScan";

const section = (...texts: string[]): SectionText => ({
	texts,
	lower: texts.map((t) => t.toLowerCase()),
});
const END = { sectionIndex: 1e6, blockIndex: 0 };
const START = { sectionIndex: 0, blockIndex: -1 };

describe("searchBook", () => {
	it("finds a word however it is written, and tells it from what is around it", async () => {
		const hits = await searchBook(
			[section("miss", "The White Rabbit ran.")],
			"white rabbit",
			END,
		);
		expect(hits?.soFar).toEqual([
			{
				sectionIndex: 0,
				blockIndex: 1,
				before: "The ",
				match: "White Rabbit",
				after: " ran.",
			},
		]);
	});

	it("keeps what comes after the reader's place apart", async () => {
		const book = [
			section("key", "key"),
			section("key", "key", "key"),
			section("key"),
		];
		const hits = await searchBook(book, "key", {
			sectionIndex: 1,
			blockIndex: 1,
		});
		// The nearest first.
		expect(hits?.soFar.map((m) => [m.sectionIndex, m.blockIndex])).toEqual([
			[1, 1],
			[1, 0],
			[0, 1],
			[0, 0],
		]);
		expect(hits?.later.map((m) => [m.sectionIndex, m.blockIndex])).toEqual([
			[1, 2],
			[2, 0],
		]);
	});

	it("counts all of them and shows some", async () => {
		const many = Array.from({ length: 30 }, () => section("needle needle"));
		const far = await searchBook(many, "needle", END, { cap: 7 });
		expect(far?.soFarCount).toBe(30);
		expect(far?.soFar.map((m) => m.sectionIndex)).toEqual([
			29, 28, 27, 26, 25, 24, 23,
		]);
		const early = await searchBook(many, "needle", START, { cap: 7 });
		expect(early?.laterCount).toBe(30);
		expect(early?.later[0].sectionIndex).toBe(0);
	});

	it("cuts long text between words", async () => {
		const long = `${"alpha ".repeat(40)}needle ${"omega ".repeat(40)}`;
		const hits = await searchBook([section(long)], "needle", END);
		const { before, after } = hits?.soFar[0] ?? { before: "", after: "" };
		expect(before).toMatch(/^… (alpha )+$/);
		expect(after).toMatch(/^( omega)+ …$/);
	});

	it("cuts text that has no spaces", async () => {
		const hits = await searchBook(
			[section(`${"山".repeat(100)}灯${"河".repeat(100)}`)],
			"灯",
			END,
		);
		expect(hits?.soFar[0].before).toHaveLength(46 + 2);
		expect(hits?.soFar[0].after).toHaveLength(64 + 2);
	});

	it("stops when it is no longer wanted", async () => {
		const book = Array.from({ length: 500 }, () => section("needle"));
		const hits = await searchBook(book, "needle", END, {
			pause: async () => false,
		});
		expect(hits).toBeNull();
	});
});
