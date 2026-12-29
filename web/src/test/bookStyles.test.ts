import { describe, expect, it } from "vitest";
import { bookLayout } from "../lib/bookStyles";
import type { Block, StoredBook } from "../lib/spineBook";

const line = (name: string, style?: string): Block => ({
	kind: "paragraph",
	inlines: [{ kind: "text", text: "It began to rain." }],
	attrs: { class: name, style },
});
const layouts = (css: string, blocks: Block[]) => {
	const book = {
		pageCount: 1,
		blocks: () => blocks,
		fileNames: () => ["style.css", "a.xhtml"],
		source: () => css,
	} as unknown as StoredBook;
	const layoutOf = bookLayout(book);
	return blocks.map((block, i) => layoutOf(block, blocks[i - 1]));
};
const body = Array.from({ length: 20 }, () => line("body"));

describe("what a book's own styles say", () => {
	const css = `/* .body { margin: 9em } */
		p.body { margin: 0; text-indent: 1em }
		.first, .open { margin-top: 1.5em; margin-bottom: 0 }
		.after { margin: 0 0 24px }
		.sign { text-align: center !important }
		.box .body { margin-top: 5em }`;

	it("room above a paragraph is a pause between scenes", () => {
		const found = layouts(css, [
			line("first"),
			...body,
			line("open"),
			line("after"),
			line("body"),
			line("body", "margin-top: 2em"),
		]);
		expect(found.flatMap(({ pause }, i) => (pause ? [i] : []))).toEqual([
			21, 23, 24,
		]);
	});

	it("means nothing when the book has it everywhere", () => {
		const mixed = Array.from({ length: 20 }, (_, i) =>
			line(i % 3 === 0 ? "first" : "body"),
		);
		expect(layouts(css, mixed).some(({ pause }) => pause)).toBe(false);
	});

	it("some lines stand in the middle, or at the end", () => {
		expect(
			layouts(css, [
				line("body sign"),
				line("body", "text-align:right"),
				line("body"),
			]),
		).toEqual([{ align: "center" }, { align: "right" }, {}]);
	});

	it("a broken stylesheet takes no time", () => {
		const from = performance.now();
		const broken = `${css} @media print { .open { margin-top: 0 } } .x { src: url(data:font/woff;base64,${"A".repeat(600_000)}`;
		expect(layouts(broken, [...body, line("sign")]).at(-1)).toEqual({
			align: "center",
		});
		layouts(`.x { color: ${"red ".repeat(100_000)}`, body);
		expect(performance.now() - from).toBeLessThan(1500);
	});
});
