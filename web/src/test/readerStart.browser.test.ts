import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	chaptersOf,
	db,
	deleteLocalBook,
	keepChapters,
	removeLocalContent,
	saveImportedBook,
} from "../lib/db";
import { readerStart } from "../lib/readerStart";

// What the server says about the place in the book.
const server = vi.hoisted(() => ({
	isConnected: true,
	place: undefined as Record<string, unknown> | null | undefined,
}));
vi.mock("../convexClient", () => ({
	convexClient: {
		connectionState: () => ({ isWebSocketConnected: server.isConnected }),
		watchQuery: () => ({
			onUpdate: () => () => {},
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
			sectionIndex: 0,
			progress: null,
		});
		await db.progress.put(place(1, 10, 0));
		expect(await readerStart("book")).toMatchObject({
			sectionIndex: 1,
			blocks: sections[1].blocks,
		});
		// Another device is further.
		server.place = { lastSectionIndex: 2, progressUpdatedAt: 20 };
		expect((await readerStart("book"))?.sectionIndex).toBe(2);
		// This one has read on since, and hasn't said so yet.
		await db.progress.put(place(1, 10, 1));
		expect((await readerStart("book"))?.sectionIndex).toBe(1);
	});

	it("doesn't wait for a server that doesn't answer", async () => {
		server.place = undefined;
		await db.progress.put(place(1, 10, 0));
		const started = performance.now();
		expect((await readerStart("book"))?.sectionIndex).toBe(1);
		expect(performance.now() - started).toBeLessThan(1000);
		expect(await readerStart("elsewhere")).toBeNull();
	});
});
