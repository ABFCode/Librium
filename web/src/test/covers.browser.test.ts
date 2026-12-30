import { liveQuery } from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	coverRound,
	fetchCovers,
	forgetCovers,
	knownCovers,
	saveCovers,
} from "../lib/covers";
import { db, saveImportedBook } from "../lib/db";

const answer = vi.fn<(url: string) => Promise<Response>>();
const row = (bookId: string) => ({
	bookId,
	title: bookId,
	sectionCount: 1,
	parserVersion: "",
	addedAt: 1,
});
const ask = (bookId: string, version = 1, signature = "a") => ({
	bookId,
	url: `https://covers.test/${bookId}?${signature}`,
	version,
});

describe("covers from the server", () => {
	beforeEach(async () => {
		await Promise.all(db.tables.map((table) => table.clear()));
		forgetCovers();
		answer.mockReset();
		answer.mockImplementation(async (url) => new Response(new Blob([url])));
		vi.stubGlobal("fetch", (url: string) => answer(url));
	});
	afterEach(() => vi.unstubAllGlobals());

	it("are fetched once each, shown and kept, however often they are asked for", async () => {
		await db.books.bulkPut(["a", "b", "c"].map(row));
		fetchCovers(["a", "b", "c"].map((id) => ask(id)));
		// Every cover that comes in changes the books, and the addresses with them.
		fetchCovers(["a", "b", "c"].map((id) => ask(id, 1, "new-signature")));
		await expect.poll(() => Object.keys(knownCovers([]))).toHaveLength(3);
		await saveCovers(await db.books.toArray());
		expect(
			(await db.books.toArray()).filter((book) => book.coverBlob),
		).toHaveLength(3);
		fetchCovers(["b", "c"].map((id) => ask(id)));
		expect(answer).toHaveBeenCalledTimes(3);

		// The address stays the same when the cover comes from this device.
		const shown = knownCovers([]);
		expect(knownCovers(await db.books.toArray())).toEqual(shown);
	});

	it("get an address when they are shown, not hundreds of them at once", async () => {
		const made = vi.spyOn(URL, "createObjectURL");
		const blob = new Blob(["cover"]);
		const covers = knownCovers(
			Array.from({ length: 300 }, (_, i) => ({
				...row(`b${i}`),
				coverBlob: blob,
			})),
		);
		expect(Object.keys(covers)).toHaveLength(300);
		expect("b7" in covers).toBe(true);
		expect("none" in covers).toBe(false);
		expect(made).not.toHaveBeenCalled();
		expect(covers.b7).toBe(covers.b7);
		expect(made).toHaveBeenCalledTimes(1);
		made.mockRestore();
	});

	it("wait for a book's row, and stay when the book itself is downloaded", async () => {
		fetchCovers([ask("a", 5)]);
		await expect.poll(() => knownCovers([]).a).toBeDefined();
		const shown = knownCovers([]).a;
		// The row comes later, with the cover from inside the file.
		await db.books.put({ ...row("a"), coverBlob: new Blob(["inside"]) });
		expect(knownCovers(await db.books.toArray()).a).toBe(shown);
		await saveCovers(await db.books.toArray());
		const [saved] = await db.books.toArray();
		expect(saved.coverVersion).toBe(5);
		expect(knownCovers([saved]).a).toBe(shown);
	});

	it("does not replace a newer cover or recreate a book removed during a batch", async () => {
		const books = ["a", "b", "c"].map(row);
		await db.books.bulkPut(books);
		fetchCovers(books.map((book) => ask(book.bookId, 2)));
		await expect.poll(() => Object.keys(knownCovers([]))).toHaveLength(3);
		await db.books.update("b", {
			coverVersion: 3,
			coverBlob: new Blob(["newer"]),
		});
		await db.books.delete("c");
		await saveCovers(books);
		expect((await db.books.toArray()).map((b) => b.coverVersion)).toEqual([
			2, 3,
		]);
	});

	it("come again when they were replaced on another device", async () => {
		await db.books.put(row("a"));
		fetchCovers([ask("a", 1)]);
		await expect.poll(() => knownCovers([]).a).toBeDefined();
		const old = knownCovers([]).a;
		fetchCovers([ask("a", 2)]);
		await expect.poll(() => knownCovers([]).a).not.toBe(old);
		expect(answer).toHaveBeenCalledTimes(2);
	});

	it("are shown from the server when they can't be read", async () => {
		answer.mockRejectedValue(new TypeError("Failed to fetch"));
		const before = coverRound();
		fetchCovers([ask("a")]);
		await expect.poll(coverRound).toBe(before + 1);
		expect(knownCovers([]).a).toBe(ask("a").url);
		fetchCovers([ask("a")]);
		expect(answer).toHaveBeenCalledTimes(1);
	});
});

it("keeps a book's words where files can't be kept, as in a private tab", async () => {
	await Promise.all(db.tables.map((table) => table.clear()));
	const put = vi.spyOn(db.images, "bulkPut").mockImplementationOnce(() => {
		throw new DOMException("Error preparing Blob/File data", "UnknownError");
	});
	const file = new Blob(["picture"]);
	await saveImportedBook({
		bookId: "book",
		title: "A Test",
		cover: { blob: file },
		sections: [{ orderIndex: 0, title: "One", depth: 0, blocks: [] }],
		images: [{ href: "a.png", blob: file }],
	});
	expect(await db.sections.count()).toBe(1);
	expect((await db.books.get("book"))?.coverBlob).toBeUndefined();
	put.mockRestore();
});

it("never shows a downloaded book without what was known about it", async () => {
	await Promise.all(db.tables.map((table) => table.clear()));
	const seen: (number | undefined)[] = [];
	const watching = liveQuery(() => db.books.get("book")).subscribe((book) => {
		if (book) {
			seen.push(book.coverVersion);
		}
	});
	await saveImportedBook(
		{
			bookId: "book",
			title: "From the file",
			cover: { blob: new Blob(["inside"]) },
			sections: [],
			images: [],
		},
		db,
		{ title: "Renamed", coverBlob: new Blob(["replaced"]), coverVersion: 5 },
	);
	await expect.poll(() => seen.length).toBeGreaterThan(0);
	await new Promise((resolve) => setTimeout(resolve, 50));
	watching.unsubscribe();
	expect(seen).toEqual([5]);
	expect((await db.books.get("book"))?.title).toBe("Renamed");
});
