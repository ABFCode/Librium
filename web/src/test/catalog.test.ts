import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, it } from "vitest";
import allowed from "../../catalog/allowed.json";
import { catalogSearch, type Edition, gutenbergId } from "../lib/catalog";

const search = catalogSearch([
	[12, "Jane Eyre", "Charlotte Brontë", ["en"], ["Novels"], 100, 0],
	[20, "Jane Eyre", "Charlotte Brontë", ["fr"], ["Novels"], 100, 0],
	[30, "Jane Austen", "An author", ["en"], ["Biography"], 100, 1],
]);
const all = { query: "", shelf: "", language: "", limit: 1 };

it("keeps popularity order, counts beyond the page and combines the filters", () => {
	expect(search({ ...all, query: "jane" })).toMatchObject({
		total: 3,
		books: [[12, "Jane Eyre", "Charlotte Brontë", ["en"], ["Novels"], 100, 0]],
	});
	expect(
		search({ ...all, query: "BRONTE jane", language: "fr", shelf: "Novels" })
			.books[0][0],
	).toBe(20);
	expect(
		search({ ...all, query: "jane", language: "fr", shelf: "Biography" }).total,
	).toBe(0);
});

it("looks up an edition by number or book page even with a filter selected", () => {
	expect(search({ ...all, query: "12", language: "fr" }).total).toBe(0);
	expect(search({ ...all, query: "12" }).books[0][0]).toBe(12);
	for (const query of [
		"#12",
		"https://www.gutenberg.org/ebooks/12#download",
		"http://gutenberg.org/12",
	]) {
		expect(search({ ...all, query, language: "fr" }).books[0][0]).toBe(12);
	}
	expect(
		gutenbergId("https://www.gutenberg.org.example/ebooks/12"),
	).toBeUndefined();
	expect(
		gutenbergId("https://www.gutenberg.org/ebooks/12/../3"),
	).toBeUndefined();
});

it("ships the same editions and formats in both halves of the catalog", () => {
	const rows: Edition[] = JSON.parse(
		gunzipSync(readFileSync("catalog/gutenberg.bin")).toString(),
	);
	const bits = Buffer.alloc(allowed.length / 2);
	for (const [id, , , , , size, plain] of rows) {
		if (
			!Number.isSafeInteger(id) ||
			id <= 0 ||
			size <= 0 ||
			size > 10 * 1024 * 1024
		)
			throw new Error(`Bad edition ${id}`);
		bits[Math.floor(id / 4)] |= (plain + 1) << (2 * (id % 4));
	}
	expect(rows.length).toBeGreaterThan(70000);
	expect(bits.toString("hex")).toBe(allowed);
});

it("groups only identical titles, authors and languages and keeps numeric titles searchable", () => {
	const lookup = catalogSearch([
		[813, "Some book", "A", ["en"], [], 15, 1],
		[5, "813", "B", ["en"], [], 16, 0],
		[6, "813", "B", ["en"], [], 10, 1],
		[7, "813", "B", ["fr"], [], 13, 0],
	]);
	const results = lookup({ ...all, query: "813", limit: 3 });
	expect(results.total).toBe(4);
	expect(results.books.map((book) => book[0])).toEqual([813, 5, 7]);
	expect(results.groups[5].map((book) => book[0])).toEqual([5, 6]);
	expect(results.hasMore).toBe(false);
	expect(lookup({ ...all, query: "#813" }).total).toBe(1);
});
