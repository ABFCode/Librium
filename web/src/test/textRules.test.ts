import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readBlankLines } from "../lib/blankLines";
import type { BlockPayload, InlinePayload } from "../lib/blockText";
import {
	inUse,
	isAbout,
	makeCleaner,
	placesIn,
	type TextRule,
} from "../lib/textRules";

const rule = (find: string, replace = "", isLine = false, createdAt = 1) =>
	({ find, replace, isLine, createdAt }) satisfies TextRule;
const text = (value: string, extra: Partial<InlinePayload> = {}) => ({
	kind: "text",
	text: value,
	...extra,
});
const paragraph = (...inlines: InlinePayload[]): BlockPayload => ({
	kind: "paragraph",
	inlines,
});
const clean = (value: string, ...rules: TextRule[]) =>
	makeCleaner(rules).text(value);

describe("corrections", () => {
	it("replace a name, and not a part of another", () => {
		expect(
			clean("Lin met Linda. “Lin’s here,” said Lin.", rule("Lin", "Ryn")),
		).toBe("Ryn met Linda. “Ryn’s here,” said Ryn.");
	});

	it("take a name with its capitals, and other words with any", () => {
		expect(clean("Will will go.", rule("Will", "Bill"))).toBe("Bill will go.");
		expect(
			clean(
				"Sect leader! The sect leader left.",
				rule("sect leader", "patriarch"),
			),
		).toBe("Patriarch! The patriarch left.");
	});

	it("find words with other quotation marks or spaces between", () => {
		expect(clean("the Demon’s\u00a0 Eye", rule("Demon's Eye", "Red Eye"))).toBe(
			"the Red Eye",
		);
	});

	it("find a name in writing without spaces", () => {
		expect(clean("그때 김수현이 말했다", rule("김수현", "이도현"))).toBe(
			"그때 이도현이 말했다",
		);
	});

	it("prefer the longer one, and don't correct what another wrote", () => {
		const rules = [rule("Zhao", "Chao"), rule("Zhao Lin", "Zhao Ling")];
		expect(clean("Zhao Lin and Zhao", ...rules)).toBe("Zhao Ling and Chao");
		// Two names mixed up all through a book.
		expect(clean("Ann saw Bea", rule("Ann", "Bea"), rule("Bea", "Ann"))).toBe(
			"Bea saw Ann",
		);
	});

	it("use the newer one of two for the same words", () => {
		expect(
			clean("Lin", rule("Lin", "New", false, 2), rule("Lin", "Old", false, 1)),
		).toBe("New");
	});

	it("take signs as they are", () => {
		expect(clean("a+b (c) [d]", rule("a+b (c)", "x"))).toBe("x [d]");
		expect(clean("cost", rule("cost", "$& $1"))).toBe("$& $1");
	});

	it("know what belongs to a word and what only follows it", () => {
		const seo = rule("Seo", "Suh");
		expect(clean("Seo's Seo-ssi, Seo-nim! Seo-yeon Seo’ll", seo)).toBe(
			"Suh's Suh-ssi, Suh-nim! Seo-yeon Suh’ll",
		);
		expect(clean("Xi'an, Xi’s", rule("Xi", "Shi"))).toBe("Xi'an, Shi’s");
		expect(clean("I can, you can't.", rule("can", "may"))).toBe(
			"I may, you can't.",
		);
		expect(clean("Ha-yeon met yeon", rule("yeon", "yun"))).toBe(
			"Ha-yeon met yun",
		);
		expect(clean("1, 1.5 or 2.1", rule("1", "one"))).toBe("one, 1.5 or 2.1");
		expect(clean("Rene\u0301e Rene", rule("Rene", "Ren"))).toBe(
			"Rene\u0301e Ren",
		);
	});

	it("find Latin words among signs without spaces", () => {
		expect(clean("大BOSS出现", rule("BOSS", "Lord"))).toBe("大Lord出现");
		expect(clean("그는Lin이 Lin은", rule("Lin", "Ryn"))).toBe(
			"그는Ryn이 Ryn은",
		);
	});

	it("find words with signs in them that nobody sees", () => {
		expect(clean("Zh\u200bao L\u00adin", rule("Zhao Lin", "Li"))).toBe("Li");
	});

	it("find a name with the number of a note behind it", () => {
		const block = paragraph(
			text("Lin"),
			text("1", { sup: true }),
			text(" and Lin"),
			{ kind: "link", text: "[12]", href: "#n" },
		);
		const [shown] = makeCleaner([rule("Lin", "Ryn")]).blocks([block]);
		expect(shown.inlines?.map((run) => run.text)).toEqual([
			"Ryn",
			"1",
			" and Ryn",
			"[12]",
		]);
	});

	it("prefer the longer one also when only one of them has capitals", () => {
		const rules = [
			rule("sect", "clan"),
			rule("sect elders of the outer court", "old men"),
			rule("Sect Leader", "Patriarch"),
		];
		expect(clean("Sect Leader of the sect", ...rules)).toBe(
			"Patriarch of the clan",
		);
	});

	it("go across italics, and keep the rest of the styles", () => {
		const block = paragraph(
			text("Old "),
			text("Zhao Lin", { emph: true }),
			text(" sat."),
		);
		const [shown] = makeCleaner([rule("Old Zhao", "Elder Chao")]).blocks([
			block,
		]);
		expect(shown.inlines).toEqual([
			text("Elder Chao"),
			text(" Lin", { emph: true }),
			text(" sat."),
		]);
	});

	it("hide a line wherever it stands, without a pause in its place", () => {
		const blocks = [
			paragraph(text("One.")),
			paragraph(text("Read it at  EXAMPLE.com!")),
			paragraph(text("Two. Read it at example.com! Or not.")),
		];
		const shown = makeCleaner([
			rule("Read it at example.com!", "", true),
		]).blocks(blocks);
		// The number of blocks stays, because saved places count them.
		expect(shown).toHaveLength(3);
		expect(shown[2]).toBe(blocks[2]);
		const { blank, hasPause } = readBlankLines(shown);
		expect([...blank]).toEqual([1]);
		expect(hasPause(2)).toBe(false);
	});

	it("leave alone what they don't change", () => {
		const blocks = [paragraph(text("Nothing here."))];
		expect(makeCleaner([rule("Lin", "Ryn")]).blocks(blocks)[0]).toBe(blocks[0]);
		expect(makeCleaner([]).blocks(blocks)).toBe(blocks);
		expect(makeCleaner([rule("  ", "x")]).isIdle).toBe(true);
	});

	it("hold in the book they were made in, and in its series", () => {
		const rules = [
			{ bookId: "a" },
			{ bookId: "a", series: "Saga " },
			{ bookId: "a", series: "Saga", isOff: true },
			{ bookId: "a", deletedAt: 1 },
		];
		expect(inUse(rules, { bookId: "a" })).toEqual(rules.slice(0, 2));
		expect(inUse(rules, { bookId: "b", series: "saga" })).toEqual([rules[1]]);
		expect(inUse(rules, { bookId: "c", series: "Other" })).toEqual([]);
		// The series was given another name since.
		const seriesOf = () => "New Saga";
		expect(inUse(rules, { bookId: "b", series: "New Saga" }, seriesOf)).toEqual(
			[rules[1]],
		);
	});
});

it("finds the same by words and by patterns", () => {
	// A sign that nobody sees, far away, makes it take the other way.
	const word = fc.constantFrom(
		"Lin",
		"lin",
		"Lin's",
		"Lin-ssi",
		"Lin-a",
		"“Lin”",
		"old  Lin",
		"1.5",
		"5",
		"大Lin",
	);
	const phrase = fc.constantFrom("Lin", "lin", "old lin", "Lin's", "5", "a");
	fc.assert(
		fc.property(
			fc.array(word, { minLength: 1, maxLength: 8 }),
			fc.uniqueArray(phrase, { minLength: 1, maxLength: 5 }),
			(words, finds) => {
				const text = `${words.join(" ")} `;
				const { editsIn } = makeCleaner(finds.map((find) => rule(find, "x")));
				const places = (edits: ReturnType<typeof editsIn>) =>
					edits.map(({ from, to }) => [from, to]);
				expect(places(editsIn(text))).toEqual(places(editsIn(`${text}\u200b`)));
			},
		),
	);
});

it("knows the correction that selected words are about", () => {
	const leader = rule("sect leader", "patriarch");
	expect(isAbout(leader, "Sect leader")).toBe(true);
	expect(isAbout(rule("Demon's Eye", "x"), "Demon’s Eye ")).toBe(true);
	expect(isAbout(leader, "the sect leader")).toBe(false);
});

describe("places in corrected text", () => {
	const own = "Old Zhao met Zhao.";
	const { editsIn, text: show } = makeCleaner([rule("Zhao", "Li")]);
	const { toOwn, toShown } = placesIn(editsIn(own));

	it("lead to the same words in the book's own text, and back", () => {
		const shown = show(own);
		expect(shown).toBe("Old Li met Li.");
		const at = shown.indexOf("met");
		expect(own.slice(toOwn(at), toOwn(at + 3, true))).toBe("met");
		// Half of a corrected name is all of it.
		expect(own.slice(toOwn(5), toOwn(9, true))).toBe("Zhao me");
		expect(shown.slice(toShown(4), toShown(8, true))).toBe("Li");
		expect(own.slice(toOwn(0), toOwn(shown.length, true))).toBe(own);
	});

	it("fit for any text and corrections", () => {
		const word = fc.constantFrom("ab", "abc", "Lin", "x", "a b");
		const phrase = fc.array(word, { minLength: 1, maxLength: 12 });
		fc.assert(
			fc.property(
				phrase,
				fc.array(fc.tuple(word, fc.constantFrom("", "Q", "long one")), {
					maxLength: 3,
				}),
				(words, pairs) => {
					const text = words.join(" ");
					const cleaner = makeCleaner(
						pairs.map(([find, replace], i) => rule(find, replace, false, i)),
					);
					const edits = cleaner.editsIn(text);
					const shown = cleaner.text(text);
					const places = placesIn(edits);
					for (let from = 0; from <= shown.length; from++) {
						for (let to = from + 1; to <= shown.length; to++) {
							const [a, b] = [places.toOwn(from), places.toOwn(to, true)];
							// What was picked is within what is shown of the own words.
							expect(b).toBeGreaterThanOrEqual(a);
							expect(places.toShown(a)).toBeLessThanOrEqual(from);
							expect(places.toShown(b, true)).toBeGreaterThanOrEqual(to);
						}
					}
				},
			),
		);
	});
});

it("finds the same with many corrections as with one after the other", () => {
	const word = fc.constantFrom("ab", "abc", "a", "Ab", "b-c", "abc d", "b");
	fc.assert(
		fc.property(
			fc.array(word, { minLength: 1, maxLength: 10 }),
			fc.uniqueArray(word, { minLength: 1, maxLength: 6 }),
			(words, finds) => {
				const text = words.join(" ");
				const found = makeCleaner(finds.map((find) => rule(find, "x")))
					.editsIn(text)
					.map(({ from, to }) => text.slice(from, to));
				// Each on its own finds it at that place, or a longer one was first.
				for (const part of found) {
					expect(
						finds.some((find) =>
							find === find.toLowerCase()
								? find === part.toLowerCase()
								: find === part,
						),
					).toBe(true);
				}
				const left = clean(text, ...finds.map((find) => rule(find, "|")));
				for (const find of finds) {
					expect(makeCleaner([rule(find, "x")]).editsIn(left)).toEqual([]);
				}
			},
		),
	);
});
