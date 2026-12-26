import { describe, expect, it } from "vitest";
import type { BlockPayload } from "../lib/blockText";
import { countWords, readingTime } from "../lib/bookText";
import { chapterName, findChapters } from "../lib/chapterName";
import { chapterOpening } from "../lib/chapterOpening";

const heading = (text: string): BlockPayload => ({
	kind: "heading",
	level: 1,
	inlines: [{ kind: "text", text }],
});
const line = (text: string): BlockPayload => ({
	kind: "paragraph",
	inlines: [{ kind: "text", text }],
});
const story = line("It began to rain.");

describe("chapterName", () => {
	it.each([
		["Chapter 405: The Gate", "Chapter 405", "The Gate"],
		["Chapter 79 Yu Xi soon", "Chapter 79", "Yu Xi soon"],
		["CHAPTER 6-Nadea", "CHAPTER 6", "Nadea"],
		["Chapter Eleven: Trust", "Chapter Eleven", "Trust"],
		["Chapter II. The Middle", "Chapter II", "The Middle"],
		["第591章 白灵剑的来历", "第591章", "白灵剑的来历"],
		["Chapter 5", undefined, "Chapter 5"],
		["Chapter House", undefined, "Chapter House"],
		["Chapter 1-211", undefined, "Chapter 1-211"],
		["10: GRACE", undefined, "10: GRACE"],
		["**Chapter 77: Sister**", "Chapter 77", "Sister"],
		["Memorize - Chapter 327 (327/1068)", undefined, "Chapter 327"],
		["던전 성자-1214화(1181/1205)", undefined, "1214화"],
	])("%s", (title, label, name) => {
		expect(chapterName(title)).toEqual(label ? { label, name } : { name });
	});
});

describe("findChapters", () => {
	it("goes by the number in the title, not by the place in the book", () => {
		const titles = ["Cover", "Prologue"].concat(
			Array.from({ length: 50 }, (_, i) => `Chapter ${i + 1}: Rain`),
		);
		expect(titles[findChapters(titles, "40")[0]]).toBe("Chapter 40: Rain");
		expect(findChapters(titles, "99")).toEqual([]);
	});

	it("counts when titles have no numbers", () => {
		expect(findChapters(["Rain", "Snow", "Sun"], "2")[0]).toBe(1);
	});

	it("looks for a name", () => {
		expect(findChapters(["Rain", "Snow", "More rain"], " rain ")).toEqual([
			0, 2,
		]);
	});
});

describe("chapterOpening", () => {
	it("takes the title once, wherever the page has it", () => {
		const gate = { label: "Chapter 5", name: "The Gate" };
		const title = "Chapter 5: The Gate";
		expect(chapterOpening(title, [story])).toEqual({ ...gate, skip: 0 });
		expect(chapterOpening(title, [heading(title), story])).toEqual({
			...gate,
			skip: 1,
		});
		expect(
			chapterOpening(title, [heading("CHAPTER 5"), heading("The Gate"), story]),
		).toEqual({ ...gate, skip: 2 });
		// An ordinary line, as in many web novels.
		expect(chapterOpening(title, [line(title), story])).toEqual({
			...gate,
			skip: 1,
		});
	});

	it("adds what only the page says", () => {
		expect(
			chapterOpening("Chapter 5", [heading("Chapter 5: The Gate"), story]),
		).toEqual({ label: "Chapter 5", name: "The Gate", skip: 1 });
		expect(
			chapterOpening("Chapter 5", [
				heading("Chapter 5"),
				heading("The Gate"),
				story,
			]),
		).toEqual({ label: "Chapter 5", name: "The Gate", skip: 2 });
		expect(
			chapterOpening("The Gate", [
				heading("CHAPTER ONE"),
				heading("The Gate"),
				story,
			]),
		).toEqual({ label: "CHAPTER ONE", name: "The Gate", skip: 2 });
	});

	it("leaves a heading alone that says something else", () => {
		expect(
			chapterOpening("Chapter 7 The heir", [heading("第7章 門主"), story]),
		).toEqual({ label: "Chapter 7", name: "The heir", skip: 0 });
	});

	it("asks the page when the list has only the name of a file", () => {
		expect(
			chapterOpening("index split 003", [
				heading("ONE"),
				heading("The Gate"),
				story,
			]).name,
		).toBe("ONE");
	});

	it("passes over empty lines, but not over a picture", () => {
		const picture: BlockPayload = {
			kind: "heading",
			inlines: [{ kind: "image", src: "a.png", alt: "image" }],
		};
		expect(
			chapterOpening("Prologue", [heading("Prologue"), heading(" "), story])
				.skip,
		).toBe(2);
		expect(chapterOpening("Prologue", [picture, story]).skip).toBe(0);
	});

	it("stands below a picture or the name of a part", () => {
		const picture: BlockPayload = {
			kind: "paragraph",
			inlines: [{ kind: "image", src: "a.png" }],
		};
		expect(
			chapterOpening("Chapter 2", [picture, line("CHAPTER 2"), story]),
		).toEqual({ name: "Chapter 2", at: 1, skip: 2 });
		expect(
			chapterOpening("The Gate", [
				heading("Part One: Rain"),
				heading("The Gate"),
				story,
			]),
		).toEqual({ name: "The Gate", at: 1, skip: 2 });
	});

	it("doesn't say the number or the name again below it", () => {
		expect(chapterOpening("Chapter 8", [line("8"), story]).skip).toBe(1);
		expect(
			chapterOpening("30 The Answer", [line("THE ANSWER"), story]).skip,
		).toBe(1);
		expect(
			chapterOpening("Chapter 26", [heading("Chapter Twenty-Six"), story]).skip,
		).toBe(1);
		expect(
			chapterOpening("CHAPTER 20", [line("C H A P T E R  2 0"), story]).skip,
		).toBe(1);
		expect(
			chapterOpening("CHAPTER TWO - CAR ASKAND", [
				line("CHAPTER TWO"),
				line("CAR ASKAND"),
				story,
			]).skip,
		).toBe(2);
		expect(
			chapterOpening("1. Good Morning", [
				line("Chapter 001 Good Morning"),
				story,
			]).skip,
		).toBe(1);
		expect(
			chapterOpening("Taglios", [line("22"), line("Taglios"), story]),
		).toEqual({ label: "22", name: "Taglios", skip: 2 });
		// But what someone says is not a title.
		for (const [title, said] of [
			["Chapter 7: The Dragon", "“Dragon!”"],
			["Chapter 10", "Ten."],
			["Chapter 12: Run", "Run!"],
		]) {
			expect(
				chapterOpening(title, [heading(title), line(said), story]).skip,
			).toBe(1);
		}
		// Nor is a short first sentence.
		expect(
			chapterOpening("Chapter 8: The Rain and the River", [
				line("The rain."),
				story,
			]).skip,
		).toBe(0);
	});

	it("knows a Chinese title again without its spaces", () => {
		expect(
			chapterOpening("Chapter 2 第2章 白灵剑的来历", [
				line("第2章白灵剑的来历"),
				story,
			]).skip,
		).toBe(1);
	});
});

describe("reading time", () => {
	it("counts words, and signs where there are no spaces", () => {
		expect(countWords("It began — slowly — to rain.")).toBe(7);
		expect(countWords("山".repeat(100))).toBe(46);
		expect(countWords("한".repeat(100))).toBe(46);
		// Signs of a typeface's own, as ornaments are.
		expect(countWords("rain \ue000 rain")).toBe(3);
		expect(readingTime(2300)).toBe("10 min");
		expect(readingTime(3)).toBe("1 min");
		expect(readingTime(210_000)).toBe("15 h");
	});
});
