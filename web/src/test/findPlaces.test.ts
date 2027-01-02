import { describe, expect, it } from "vitest";
import type { PlaceMark } from "../../convex/placeMark";
import { findPlaces, type Section, wordsAt } from "../lib/findPlaces";

const p = (text: string) => ({
	kind: "paragraph",
	inlines: [{ kind: "text", text }],
});
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Sunday"];
const chapter = (n: number): Section => ({
	orderIndex: n,
	title: `Chapter ${n + 1}`,
	blocks: [
		p(`Chapter ${n + 1}`),
		...DAYS.flatMap((day, i) => [
			p(`On ${day} number ${n * 10 + i} it began to rain over the old town.`),
			p(i % 2 ? "“Yes.”" : "…"),
		]),
	],
});
const book = (from = 0, to = 6) =>
	Array.from({ length: to - from }, (_, i) => ({
		...chapter(from + i),
		orderIndex: i,
	}));
const markAt = (
	sections: Section[],
	section: number,
	block: number,
): PlaceMark => ({
	...wordsAt(sections[section].blocks ?? [], block),
	progress: section / sections.length,
	chapter: sections[section].title,
});
const find = (sections: Section[], ...marks: PlaceMark[]) =>
	findPlaces(sections, marks).map(
		(found) => found && [found.sectionIndex, found.blockIndex, found.isExact],
	);

describe("words at a place", () => {
	const { blocks = [] } = chapter(0);
	it("are those of the block, with some before and after", () => {
		expect(wordsAt(blocks, 3)).toEqual({
			text: "On Tuesday number 1 it began to rain over the old town.",
			before: "r 0 it began to rain over the old town. ...".slice(-40),
			after: '"Yes." On Wednesday number 2 it began to',
		});
	});
	it("are those of the next block that has any", () => {
		const gaps = [p("One"), { kind: "hr" }, p(" "), p("Two")];
		expect(wordsAt(gaps, 1)).toMatchObject({ text: "Two", before: "One" });
		expect(wordsAt(gaps, 9)).toMatchObject({ text: "Two" });
		expect(wordsAt([p("One"), { kind: "hr" }], 1)).toEqual({
			text: "",
			before: "One",
			after: "",
		});
		expect(wordsAt([], 0)).toEqual({ text: "", before: "", after: "" });
	});
});

describe("a place in another edition", () => {
	const old = book();
	it("is found behind new chapters", () => {
		const next = [
			{ orderIndex: 0, title: "Foreword", blocks: [p("Hello, readers.")] },
			...old.map((section, i) => ({ ...section, orderIndex: i + 1 })),
		];
		expect(find(next, markAt(old, 2, 5), markAt(old, 5, 0))).toEqual([
			[3, 5, true],
			[6, 0, true],
		]);
	});
	it("tells words apart that stand in many places", () => {
		const next = old.map((section, i) => ({ ...section, orderIndex: i + 7 }));
		for (const [section, block] of [
			[1, 2],
			[4, 4],
			[4, 12],
		]) {
			expect(find(next, markAt(old, section, block))).toEqual([
				[section + 7, block, true],
			]);
		}
	});
	it("is found with other quotation marks and spaces", () => {
		const next = old.map((section) => ({
			...section,
			blocks: section.blocks?.map((block) => {
				const [{ text }] = (block as ReturnType<typeof p>).inlines;
				return p(
					text.replace(/[“”]/g, '"').replace("…", "...").replace(" ", "  \n "),
				);
			}),
		}));
		expect(find(next, markAt(old, 3, 4), markAt(old, 3, 2))).toEqual([
			[3, 4, true],
			[3, 2, true],
		]);
	});
	it("is found when its words were corrected, by some of them or those beside", () => {
		const change = (text: string) => {
			const next = old.map((section) => ({
				...section,
				blocks: [...(section.blocks ?? [])],
			}));
			next[2].blocks[5] = p(text);
			return find(next, markAt(old, 2, 5))[0];
		};
		expect(change("On Wednesday number 22 it had begun to snow.")).toEqual([
			2,
			5,
			true,
		]);
		expect(change("Nothing of it is left.")).toEqual([2, 5, true]);
	});
	it("is found when a chapter was cut in two", () => {
		const next = old.flatMap((section, i) => [
			{
				orderIndex: i * 2,
				title: section.title,
				blocks: section.blocks?.slice(0, 6),
			},
			{
				orderIndex: i * 2 + 1,
				title: `${section.title} (2)`,
				blocks: section.blocks?.slice(6),
			},
		]);
		expect(find(next, markAt(old, 2, 9))).toEqual([[5, 3, true]]);
	});
	it("is the chapter of that name when nothing of it is left", () => {
		const gone: PlaceMark = {
			text: "These words are in no book at all.",
			before: "Nor are those before them, anywhere.",
			after: "And those after them are not, either.",
			progress: 0.1,
			chapter: "Chapter 5",
		};
		expect(find(old, gone)).toEqual([[4, 0, false]]);
		const nameless = { ...gone, chapter: undefined, progress: 0.99 };
		expect(find(old, nameless)[0]?.[0]).toBe(5);
		expect(find(old, { ...nameless, progress: 0 })).toEqual([[0, 0, false]]);
	});
	it("is not guessed from a word or two", () => {
		const short = { ...markAt(old, 2, 2), before: "", after: "" };
		expect(find(old, short)[0]?.[2]).toBe(false);
	});
	it("is nowhere in a book without text", () => {
		expect(find([], markAt(old, 0, 0))).toEqual([null]);
		expect(find([{ orderIndex: 0, title: "" }], markAt(old, 0, 0))).toEqual([
			null,
		]);
	});
	it("takes no time where the same line comes again and again", () => {
		const many = [
			{
				orderIndex: 0,
				title: "Lines",
				blocks: Array.from({ length: 200_000 }, () => p("* * *")),
			},
		];
		const from = performance.now();
		findPlaces(many, [markAt(many, 0, 100_000)]);
		expect(performance.now() - from).toBeLessThan(3_000);
	});
});

describe("many places at once", () => {
	const old = book(0, 30);
	const marks = old.flatMap((section, i) =>
		(section.blocks ?? []).map((_, block) => markAt(old, i, block)),
	);
	it.each([
		["with new chapters", (text: string) => text],
		["written anew", (text: string) => text.replace("began to", "started to")],
		["with other words", (text: string) => text.replace(/On \w+/, "Later,")],
	])("are found as each alone: %s", (_, change) => {
		const next = [
			{ orderIndex: 0, title: "Foreword", blocks: [p("Hello, readers.")] },
			...old.map((section, i) => ({
				orderIndex: i + 1,
				// Without names, so that the whole book is searched.
				title: "",
				blocks: (section.blocks as ReturnType<typeof p>[]).map((block) =>
					p(change(block.inlines[0].text)),
				),
			})),
		];
		const all = findPlaces(next, marks);
		expect(all).toEqual(marks.map((mark) => findPlaces(next, [mark])[0]));
		expect(all.some((found) => found?.isExact)).toBe(true);
	});
});
