import { describe, expect, it } from "vitest";
import type { Chapter } from "../lib/chapters";
import { progressOf, shareRead } from "../lib/progress";

const list = (...sections: number[]): Chapter[] =>
	sections.map((orderIndex) => ({
		title: `Section ${orderIndex}`,
		orderIndex,
	}));

describe("shareRead", () => {
	it("goes by the length of the text, not the number of entries", () => {
		// Two short entries, then one that is the novel.
		const chapters = list(0, 1, 2);
		const words = [50, 50, 99_750];
		const at = (sectionIndex: number, sectionFraction = 0) =>
			shareRead(chapters, words, { sectionIndex, sectionFraction });
		expect(at(0)).toBe(0);
		expect(at(2)).toBeCloseTo(0.002);
		expect(at(2, 0.5)).toBeCloseTo(0.501);
		expect(at(2, 1)).toBe(1);
	});

	it("counts the chapters within an entry together", () => {
		const chapters: Chapter[] = [
			...list(0),
			{ title: "One", orderIndex: 1, from: 0, to: 100 },
			{ title: "Two", orderIndex: 1, from: 100, to: 200 },
			...list(2),
		];
		const words = [950, 3950, 3950, 950];
		const at = (sectionIndex: number, sectionFraction: number) =>
			shareRead(chapters, words, { sectionIndex, sectionFraction });
		expect(at(1, 0)).toBeCloseTo(0.1);
		expect(at(1, 0.5)).toBeCloseTo(0.5);
		expect(at(1, 1)).toBeCloseTo(0.9);
		expect(at(2, 1)).toBe(1);
	});

	it("leaves out entries that are only a name", () => {
		const chapters = list(0, 1, 2);
		chapters[1].isEmpty = true;
		const at = (sectionIndex: number) =>
			shareRead(chapters, [100, 0, 100], { sectionIndex });
		expect(at(1)).toBe(0.5);
		expect(at(2)).toBe(0.5);
	});

	it("goes forward in a book of pictures", () => {
		expect(
			shareRead(list(0, 1, 2, 3), [0, 0, 0, 0], { sectionIndex: 3 }),
		).toBeCloseTo(0.75);
	});

	it("does not call a very long novel finished hours before its end", () => {
		const chapters = list(...Array(2000).keys());
		const words = chapters.map(() => 1500);
		const at = (sectionIndex: number, sectionFraction = 0) =>
			shareRead(chapters, words, { sectionIndex, sectionFraction });
		expect(at(1990)).toBeLessThan(0.99);
		expect(at(1999)).toBeGreaterThan(0.99);
		expect(at(1999, 1)).toBe(1);
	});

	it("stays between nothing and all of it", () => {
		expect(shareRead([], [], { sectionIndex: 0 })).toBe(0);
		const at = (sectionIndex: number, sectionFraction: number) =>
			shareRead(list(0, 1), [10, 10], { sectionIndex, sectionFraction });
		expect(at(9, 0)).toBe(1);
		expect(at(1, 5)).toBe(1);
		expect(at(0, -2)).toBe(0);
	});
});

describe("progressOf", () => {
	it("takes what was saved with the place", () => {
		const place = { sectionIndex: 1, sectionFraction: 0.5, bookFraction: 0.2 };
		expect(progressOf(place, 2)).toBe(0.2);
	});

	// History: (sectionIndex+1)/total showed a new book of 32 chapters as 3 % read.
	// Counting only finished chapters left a book with one of them at 0 % forever.
	it("counts chapters when that is all there is", () => {
		expect(progressOf(null, 32)).toBe(0);
		expect(progressOf({ sectionIndex: 0, sectionFraction: 0.5 }, 1)).toBe(0.5);
		expect(progressOf({ sectionIndex: 3, sectionFraction: 0.5 }, 10)).toBe(
			0.35,
		);
		expect(progressOf({ sectionIndex: 31, sectionFraction: 1 }, 32)).toBe(1);
		expect(progressOf({ sectionIndex: 40, sectionFraction: 1 }, 32)).toBe(1);
		expect(progressOf({ sectionIndex: 0, sectionFraction: 0.5 }, 0)).toBe(0);
	});
});
