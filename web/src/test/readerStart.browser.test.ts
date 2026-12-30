import { beforeEach, describe, expect, it, vi } from "vitest";
import { addShares, readBook } from "../lib/bookText";
import {
	chaptersOf,
	db,
	deleteLocalBook,
	keepChapters,
	removeDownloads,
	removeLocalContent,
	saveImportedBook,
} from "../lib/db";
import { readerStart } from "../lib/readerStart";

// What the server says about the place in the book.
const server = vi.hoisted(() => ({
	isConnected: true,
	onUpdate: vi.fn(() => () => {}),
	place: undefined as Record<string, unknown> | null | undefined,
}));
vi.mock("../convexClient", () => ({
	convexClient: {
		connectionState: () => ({ isWebSocketConnected: server.isConnected }),
		watchQuery: () => ({
			onUpdate: server.onUpdate,
			localQueryResult: () => server.place,
		}),
	},
}));

const sections = ["One", "Two", "Three"].map((title, orderIndex) => ({
	orderIndex,
	title,
	depth: 0,
	blocks: [{ kind: "paragraph", inlines: [{ kind: "text", text: title }] }],
}));
const place = (
	sectionIndex: number,
	syncedServerTime: number,
	dirty: 0 | 1,
) => ({
	bookId: "book",
	sectionIndex,
	blockIndex: 0,
	blockOffset: 0,
	editedAt: 1,
	dirty,
	syncedServerTime,
});

describe("opening a book", () => {
	beforeEach(async () => {
		await Promise.all(db.tables.map((table) => table.clear()));
		server.isConnected = true;
		server.onUpdate.mockClear();
		server.place = null;
		await saveImportedBook({
			bookId: "book",
			title: "A Test",
			sections,
			images: [],
		});
	});

	it("knows the chapters without reading their text", async () => {
		await db.sections.clear();
		expect((await chaptersOf("book")).map(({ title }) => title)).toEqual([
			"One",
			"Two",
			"Three",
		]);
		await removeLocalContent("book");
		expect(await chaptersOf("book")).toEqual([]);
	});

	it("makes the list once for a book from before there was one", async () => {
		await db.contents.clear();
		const chapters = await chaptersOf("book");
		expect(chapters).toHaveLength(3);
		expect(chapters[0]).not.toHaveProperty("blocks");
		// Not from a list that is out of date by now.
		await keepChapters("book", chapters.slice(1));
		expect(await db.contents.count()).toBe(0);
		await keepChapters("book", chapters);
		expect(await db.contents.count()).toBe(1);
		await deleteLocalBook("book");
		expect(await db.contents.count()).toBe(0);
	});

	it("starts at the newest place, with its text", async () => {
		expect(await readerStart("book")).toMatchObject({
			index: 0,
			progress: null,
		});
		await db.progress.put(place(1, 10, 0));
		expect(await readerStart("book")).toMatchObject({
			index: 1,
			blocks: sections[1].blocks,
		});
		// Another device is further.
		server.place = { lastSectionIndex: 2, progressUpdatedAt: 20 };
		expect((await readerStart("book"))?.index).toBe(2);
		// This one has read on since, and hasn't said so yet.
		await db.progress.put(place(1, 10, 1));
		expect((await readerStart("book"))?.index).toBe(1);
	});

	it("doesn't wait for a server that doesn't answer", async () => {
		server.place = undefined;
		await db.progress.put(place(1, 10, 0));
		expect((await readerStart("book"))?.index).toBe(1);
		expect(await readerStart("elsewhere")).toBeNull();
		expect(server.onUpdate).not.toHaveBeenCalled();
	});
});

it("returns existing word counts without a write transaction", async () => {
	await db.contents.put({
		bookId: "counted",
		chapters: sections,
		words: [1, 2, 3],
	});
	const transactions = vi.spyOn(db, "transaction");
	try {
		expect((await readerStart("counted"))?.words).toEqual([1, 2, 3]);
		expect(transactions).not.toHaveBeenCalled();
	} finally {
		transactions.mockRestore();
	}
});

it("preserves missing section slots and stops at a cancelled batch", async () => {
	const bookId = "sparse";
	await saveImportedBook({ bookId, title: "Book", sections, images: [] });
	await db.sections.delete([bookId, 1]);
	const parts: string[][][] = [];
	const collect = (texts: string[][]) => {
		parts.push(texts);
		return false;
	};
	expect(await readBook(bookId, sections, 2, collect)).toBe(false);
	expect(parts).toEqual([[["One"], []]]);
	await readBook(bookId, [sections[2], sections[0]], 2, collect);
	expect(parts[1]).toEqual([["Three"], ["One"]]);
});

it("fills in only missing progress and clears only the selected downloads", async () => {
	const ids = ["first", "second", "third"];
	for (const bookId of ids) {
		await saveImportedBook({
			bookId,
			title: "Book",
			sections,
			images: [{ href: "cover", blob: new Blob() }],
		});
		await db.progress.put({ ...place(1, 2, 1), bookId });
	}
	await db.progress.update("second", { bookFraction: 0.9 });
	await addShares();
	expect(
		(await db.progress.bulkGet(ids)).map((row) => row?.bookFraction),
	).toEqual([1 / 3, 0.9, 1 / 3]);
	await removeDownloads(["first", "third"], db);
	expect(
		(await db.books.bulkGet(ids)).map((row) => !!row?.parserVersion),
	).toEqual([false, true, false]);
	expect((await db.contents.bulkGet(ids)).map(Boolean)).toEqual([
		false,
		true,
		false,
	]);
	for (const id of ids) {
		expect(await db.sections.where("bookId").equals(id).count()).toBe(
			id === "second" ? 3 : 0,
		);
		expect(await db.images.where("bookId").equals(id).count()).toBe(
			id === "second" ? 1 : 0,
		);
		expect((await db.progress.get(id))?.dirty).toBe(1);
	}
});
