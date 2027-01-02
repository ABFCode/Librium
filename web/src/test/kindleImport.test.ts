import { describe, expect, it, vi } from "vitest";
import { buildFixtureEpub } from "../../e2e/fixtureEpub";
import {
	isBookFile,
	needsConversion,
	withoutKindleCopies,
} from "../lib/bookFiles";
import { convertToEpub } from "../lib/convertToEpub";
import { parseEpubToPayload } from "../lib/epub";
import { payloadText } from "./corpusFixtures";
import { kindleFile, protectedKindleFile } from "./kindleFixtures";

describe("Kindle files", () => {
	it.each(["newer.azw3", "older.mobi"] as const)(
		"%s becomes a whole book",
		(name) => {
			const epub = convertToEpub(kindleFile(name), name);
			const payload = parseEpubToPayload(epub);
			expect(payload.metadata).toMatchObject({
				title: "The Hill Road",
				authors: ["Ann Walker"],
			});
			expect(payload.sections.map(({ title }) => title)).toEqual([
				"The Start",
				"Lists and Tables",
				"A Part of It",
				"The Long One",
			]);
			expect(payloadText(payload)).toContain("The road went on over the hill");
			expect(payload.cover?.bytes.length).toBeGreaterThan(0);
			expect(payload.images.length).toBeGreaterThan(0);
			// Added again, it is recognized by its bytes.
			expect(convertToEpub(kindleFile(name), name)).toEqual(epub);
		},
	);

	it("says why a book can't be added", () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const add = (bytes: Uint8Array) => () => convertToEpub(bytes, "a.mobi");
		expect(add(protectedKindleFile())).toThrow("copy-protected");
		expect(add(kindleFile("older.mobi").slice(0, 9000))).toThrow("damaged");
		expect(add(new TextEncoder().encode("Just a few words"))).toThrow(
			"damaged",
		);
	});

	it("takes an EPUB that is only named like one", () => {
		const epub = buildFixtureEpub();
		expect(convertToEpub(epub, "a.azw3")).toEqual(epub);
	});
});

describe("what can be added", () => {
	it("goes by the end of the name", () => {
		const isBook = (name: string) => isBookFile(new File([], name));
		for (const name of ["a.txt", "a.MD", "a.markdown", "a.MOBI", "b.azw3"]) {
			expect([isBook(name), needsConversion(name)]).toEqual([true, true]);
		}
		expect([isBook("a.epub"), needsConversion("a.epub")]).toEqual([
			true,
			false,
		]);
		for (const name of ["cover.jpg", "txt", "mobi", "a.epub.part"]) {
			expect(isBook(name)).toBe(false);
		}
	});

	it("takes a book once that is there in several formats", () => {
		const add = (...paths: string[]) =>
			withoutKindleCopies(
				paths.map((path) => ({ path, file: new File([], path) })),
			).map(({ name }) => name);
		expect(add("/a/1.mobi", "/a/1.epub", "/a/1.azw3", "/a/1.txt")).toEqual([
			"/a/1.epub",
			"/a/1.txt",
		]);
		expect(add("/a/1.mobi", "/a/1.azw3")).toEqual(["/a/1.azw3"]);
		// Another folder's "1" is another book.
		expect(add("/a/1.mobi", "/b/1.epub")).toEqual(["/a/1.mobi", "/b/1.epub"]);
	});
});
