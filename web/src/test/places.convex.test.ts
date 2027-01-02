import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { editionOf, fileOfBook, fileOfEdition } from "../../convex/edition";
import type { PlaceMark } from "../../convex/placeMark";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const FIRST = "a".repeat(64);
const NEWER = "b".repeat(64);
const NEWER_FILE = NEWER.slice(0, 16);

const mark = (edition?: string, text = "It began to rain."): PlaceMark => ({
	edition,
	text,
	before: "Before.",
	after: "After.",
	progress: 0.5,
	chapter: "Rain",
});

const seed = async () => {
	const t = convexTest(schema, modules);
	const make = (name: string) =>
		t.run(async (ctx) => {
			const ownerId = await ctx.db.insert("users", {
				authProvider: "better-auth",
				externalId: name,
				createdAt: 1,
			});
			const bookId = await ctx.db.insert("books", {
				ownerId,
				title: name,
				contentHash: FIRST,
				sectionCount: 10,
				fileSize: 100,
				createdAt: 1,
				updatedAt: 1,
			});
			const epubKey = `books/${bookId}/book.epub`;
			await ctx.db.patch(bookId, { epubKey });
			return bookId;
		});
	const bookId = await make("ann");
	const bensId = await make("ben");
	const ann = t.withIdentity({ subject: "ann" });
	const read = (
		section: number,
		{
			base = 0,
			device = "phone",
			...args
		}: {
			base?: number;
			device?: string;
			mark?: PlaceMark;
			block?: number;
		} = {},
	) =>
		ann.mutation(api.userBooks.updateProgress, {
			bookId,
			lastSectionIndex: section,
			lastBlockIndex: args.block ?? 3,
			lastBlockOffset: 0.5,
			lastSectionFraction: 0.25,
			mark: args.mark,
			baseServerTime: base,
			deviceId: device,
		});
	const attach = (
		args: Partial<{
			contentHash: string;
			replaces: string;
			sectionCount: number;
		}> = {},
	) =>
		ann.mutation(internal.bookUpdates.attachUpdate, {
			bookId,
			contentHash: NEWER,
			replaces: FIRST,
			verifiedSize: 300,
			sectionCount: 12,
			fileName: "newer.epub",
			...args,
		});
	const place = () =>
		ann.query(api.userBooks.getUserBook, { bookId, knowsEditions: true });
	const book = () => ann.query(api.books.getBook, { bookId });
	return { t, ann, bookId, bensId, read, attach, place, book };
};

describe("editions", () => {
	test("the first file, cut as it always was, needs no name", () => {
		expect(editionOf("", 1)).toBeUndefined();
		expect(fileOfEdition(undefined)).toBe("");
		expect(editionOf("", 2)).toBe(":2");
		expect(editionOf(NEWER_FILE, 1)).toBe(NEWER_FILE);
		expect(editionOf(NEWER_FILE, 2)).toBe(`${NEWER_FILE}:2`);
		for (const file of ["", NEWER_FILE]) {
			for (const numbering of [1, 2]) {
				expect(fileOfEdition(editionOf(file, numbering))).toBe(file);
			}
		}
	});
	test("a book that was updated names its file, until it has the first again", () => {
		expect(fileOfBook({})).toBe("");
		expect(fileOfBook({ contentHash: FIRST })).toBe("");
		const originalHash = FIRST;
		expect(fileOfBook({ contentHash: NEWER, originalHash })).toBe(NEWER_FILE);
		expect(fileOfBook({ contentHash: FIRST, originalHash })).toBe("");
		// From before files had a hash.
		expect(fileOfBook({ contentHash: NEWER, originalHash: "unknown" })).toBe(
			NEWER_FILE,
		);
	});
});

describe("a reading place with its words", () => {
	test("keeps them, in its history and when it is restored, too", async () => {
		const { ann, bookId, read, place } = await seed();
		const first = await read(2, { mark: mark() });
		expect(first.mark).toMatchObject({ text: "It began to rain." });
		const second = await read(5, {
			base: first.serverTime,
			mark: mark(undefined, "Later."),
		});
		const { history, current } = await ann.query(
			api.userBooks.listProgressHistory,
			{ bookId, knowsEditions: true },
		);
		expect(current?.mark?.text).toBe("Later.");
		expect(history[0]).toMatchObject({
			sectionIndex: 2,
			mark: { text: "It began to rain." },
		});
		const restored = await ann.mutation(api.userBooks.restoreProgress, {
			bookId,
			historyId: history[0]._id,
			baseServerTime: second.serverTime,
		});
		expect(restored.mark?.text).toBe("It began to rain.");
		expect((await place())?.mark?.text).toBe("It began to rain.");
	});

	test("loses them when an older Librium reads on", async () => {
		const { read, place } = await seed();
		const { serverTime } = await read(2, { mark: mark() });
		await read(3, { base: serverTime });
		expect(await place()).toMatchObject({ lastSectionIndex: 3 });
		expect((await place())?.mark).toBeUndefined();
	});

	test("gets them for the same place without a new version", async () => {
		const { read, place } = await seed();
		const { serverTime } = await read(2);
		const again = await read(2, { base: serverTime, mark: mark() });
		expect(again.serverTime).toBe(serverTime);
		expect((await place())?.mark?.text).toBe("It began to rain.");
	});

	test("is no longer than it has to be, and says a real edition", async () => {
		const { read, place } = await seed();
		await read(2, { mark: { ...mark(), text: "x".repeat(5000), progress: 7 } });
		expect((await place())?.mark).toMatchObject({
			text: "x".repeat(200),
			progress: 1,
		});
		await expect(read(3, { mark: mark("not one") })).rejects.toThrow("edition");
	});

	test("the same numbers in another edition are another place", async () => {
		const { ann, bookId, read, attach, place } = await seed();
		const first = await read(2, { mark: mark() });
		await attach();
		const second = await read(2, {
			base: first.serverTime,
			mark: mark(NEWER_FILE),
		});
		expect(second.serverTime).toBeGreaterThan(first.serverTime);
		expect((await place())?.mark?.edition).toBe(NEWER_FILE);
		const { history } = await ann.query(api.userBooks.listProgressHistory, {
			bookId,
			knowsEditions: true,
		});
		expect(history).toHaveLength(1);
		expect(history[0].mark?.edition).toBeUndefined();
	});
});

describe("a book with a newer file", () => {
	test("has its key, hash, size and chapters at once, and the rest as before", async () => {
		const { attach, book, t } = await seed();
		const before = await book();
		const result = await attach();
		expect(result).toEqual({ ok: true, oldKey: before?.epubKey });
		const after = await book();
		expect(after).toMatchObject({
			title: "ann",
			contentHash: NEWER,
			originalHash: FIRST,
			fileSize: 300,
			sectionCount: 12,
			epubKey: `books/${before?._id}/book-${NEWER_FILE}.epub`,
		});
		const isAttached = (key: string) =>
			t.query(internal.maintenance.isKeyAttached, { key });
		expect(await isAttached(before?.epubKey ?? "")).toBe(false);
		expect(await isAttached(after?.epubKey ?? "")).toBe(true);
		// The same again, when the answer was lost.
		expect(await attach()).toEqual({ ok: true, oldKey: null });
	});

	test("is not updated from a file that another device has replaced", async () => {
		const { attach, book } = await seed();
		await attach();
		const other = "c".repeat(64);
		expect(await attach({ contentHash: other })).toEqual({ ok: false });
		expect((await book())?.contentHash).toBe(NEWER);
		expect(await attach({ contentHash: other, replaces: NEWER })).toMatchObject(
			{ ok: true },
		);
		expect(await book()).toMatchObject({
			contentHash: other,
			originalHash: FIRST,
		});
	});

	test("takes no count of chapters from a device that has the old one", async () => {
		const { ann, bookId, attach, book } = await seed();
		const count = (sectionCount: number, edition?: string) =>
			ann.mutation(api.books.setSectionCount, {
				bookId,
				sectionCount,
				edition,
			});
		await count(11);
		expect((await book())?.sectionCount).toBe(11);
		await attach();
		await count(11);
		expect((await book())?.sectionCount).toBe(12);
		await count(13, NEWER_FILE);
		expect((await book())?.sectionCount).toBe(13);
	});

	test("takes a place that was read in the old one, as it is", async () => {
		const { read, attach, place } = await seed();
		const { serverTime } = await read(2, { mark: mark() });
		await attach({ sectionCount: 4 });
		// It had ten chapters, and the new one has four.
		const late = await read(8, { base: serverTime, mark: mark() });
		expect(late.accepted).toBe(true);
		expect(await place()).toMatchObject({ lastSectionIndex: 8 });
		// In the new one there is no ninth.
		await read(8, { base: late.serverTime, mark: mark(NEWER_FILE) });
		expect(await place()).toMatchObject({ lastSectionIndex: 3 });
	});

	test("takes none that doesn't say where it counts", async () => {
		const { ann, bookId, read, attach, place } = await seed();
		const first = await read(2, { mark: mark() });
		await attach();
		// Not turned away for good: it is sent again by the next version.
		await expect(read(6, { base: first.serverTime })).rejects.toThrow("reload");
		expect(await place()).toMatchObject({ lastSectionIndex: 2 });
		const bookmark = {
			bookId,
			sectionIndex: 1,
			blockIndex: 1,
			offset: 0,
			clientKey: "k",
		};
		await expect(
			ann.mutation(api.bookmarks.createBookmark, bookmark),
		).rejects.toThrow("reload");
		await ann.mutation(api.bookmarks.createBookmark, {
			...bookmark,
			mark: mark(),
		});
	});

	test("keeps the numbers of its text from a Librium that knows no editions", async () => {
		const { ann, bookId, read, attach } = await seed();
		const add = (clientKey: string, edition?: string) =>
			ann.mutation(api.bookmarks.createBookmark, {
				bookId,
				sectionIndex: 4,
				blockIndex: 1,
				offset: 0,
				clientKey,
				mark: mark(edition),
			});
		await read(2, { mark: mark() });
		await add("first");
		const place = () => ann.query(api.userBooks.getUserBook, { bookId });
		const keys = async () =>
			(await ann.query(api.bookmarks.listByUserBook, { bookId })).map(
				({ clientKey }) => clientKey,
			);
		expect((await place())?.progressUpdatedAt).toBeGreaterThan(0);
		await attach();
		const newId = await add("second", NEWER_FILE);
		// Without a version it takes no place over.
		expect((await place())?.progressUpdatedAt).toBeUndefined();
		expect(await keys()).toEqual(["first"]);
		await ann.mutation(api.bookmarks.deleteBookmark, { bookmarkId: newId });
		expect(await keys()).toEqual(["first", "second"]);
	});

	test("shows a Librium that knows no editions no history of other numbers", async () => {
		const { ann, bookId, read, attach } = await seed();
		await read(2, { mark: mark() });
		await read(6, { mark: mark() });
		const old = () => ann.query(api.userBooks.listProgressHistory, { bookId });
		expect((await old()).current).not.toBeNull();
		await attach();
		expect(await old()).toEqual({ current: null, history: [] });
		const all = await ann.query(api.userBooks.listProgressHistory, {
			bookId,
			knowsEditions: true,
		});
		expect(all.current).not.toBeNull();
	});

	test("takes one without words when nobody can find them any more", async () => {
		const { ann, bookId, attach, place } = await seed();
		await attach();
		const sent = await ann.mutation(api.userBooks.updateProgress, {
			bookId,
			lastSectionIndex: 6,
			knowsEditions: true,
		});
		expect(sent.accepted).toBe(true);
		expect((await place())?.mark).toBeUndefined();
		await ann.mutation(api.bookmarks.createBookmark, {
			bookId,
			sectionIndex: 1,
			blockIndex: 1,
			offset: 0,
			clientKey: "k",
			knowsEditions: true,
		});
	});

	test("says a place in its own numbers without turning anyone away", async () => {
		const { ann, bookId, read, attach, place } = await seed();
		const first = await read(2, { mark: mark() });
		await attach();
		const restate = (section: number, edition?: string, time?: number) =>
			ann.mutation(api.userBooks.restatePlace, {
				bookId,
				lastSectionIndex: section,
				lastBlockIndex: 1,
				lastBlockOffset: 0,
				lastSectionFraction: 0,
				lastBookFraction: 0.4,
				mark: mark(edition),
				serverTime: time ?? first.serverTime,
			});
		// Not in the old file's numbers, nor for a place that is over.
		await restate(9);
		await restate(9, NEWER_FILE, 1);
		expect(await place()).toMatchObject({ lastSectionIndex: 2 });
		await restate(4, NEWER_FILE);
		expect(await place()).toMatchObject({
			lastSectionIndex: 4,
			lastBookFraction: 0.4,
			progressUpdatedAt: first.serverTime,
		});
		// It was said already.
		await restate(7, NEWER_FILE);
		expect(await place()).toMatchObject({ lastSectionIndex: 4 });
		// Another device read on in the old file meanwhile, knowing that version.
		const late = await read(3, {
			base: first.serverTime,
			device: "pc",
			mark: mark(),
		});
		expect(late.accepted).toBe(true);
	});

	test("shows how far someone is by the place itself", async () => {
		const { ann, read, attach } = await seed();
		await read(9, { mark: { ...mark(), progress: 0.9 } });
		await attach({ sectionCount: 100 });
		const [entry] = await ann.query(api.userBooks.listByUser, {});
		expect(entry).toMatchObject({ progress: 0.9, totalSections: 100 });
	});
});

describe("words for older places", () => {
	test("are only added where there are none, and for one's own", async () => {
		const { t, ann, bookId, bensId, read, place } = await seed();
		const first = await read(2);
		await read(5, { base: first.serverTime });
		const now = await place();
		const { history } = await ann.query(api.userBooks.listProgressHistory, {
			bookId,
			knowsEditions: true,
		});
		const make = (key: string, more: { mark?: PlaceMark } = {}) =>
			ann.mutation(api.bookmarks.createBookmark, {
				bookId,
				sectionIndex: 1,
				blockIndex: 1,
				offset: 0,
				clientKey: key,
				...more,
			});
		const bare = await make("bare");
		const known = await make("known", { mark: mark(undefined, "Known.") });
		const gone = await make("gone");
		await ann.mutation(api.bookmarks.deleteBookmark, { bookmarkId: gone });
		const bens = await t
			.withIdentity({ subject: "ben" })
			.mutation(api.bookmarks.createBookmark, {
				bookId: bensId,
				sectionIndex: 1,
				blockIndex: 1,
				offset: 0,
			});
		const describeAll = (ids: Id<"bookmarks">[]) =>
			ann.mutation(api.userBooks.describePlaces, {
				bookId,
				current: {
					serverTime: now?.progressUpdatedAt ?? 0,
					mark: mark(undefined, "Now."),
				},
				history: history.map(({ _id }) => ({
					id: _id,
					mark: mark(undefined, "Then."),
				})),
				bookmarks: ids.map((id) => ({ id, mark: mark(undefined, "There.") })),
			});
		await describeAll([bare, known, gone, bens]);
		const marks = await t.run(async (ctx) =>
			Promise.all(
				[bare, known, gone, bens].map(
					async (id) => (await ctx.db.get(id))?.mark?.text ?? null,
				),
			),
		);
		expect(marks).toEqual(["There.", "Known.", null, null]);
		expect(await place()).toMatchObject({
			mark: { text: "Now." },
			progressUpdatedAt: now?.progressUpdatedAt,
		});
		const after = await ann.query(api.userBooks.listProgressHistory, {
			bookId,
			knowsEditions: true,
		});
		expect(after.history[0].mark?.text).toBe("Then.");
	});

	test("go when a bookmark is deleted", async () => {
		const { t, ann, bookId } = await seed();
		const bookmarkId = await ann.mutation(api.bookmarks.createBookmark, {
			bookId,
			sectionIndex: 1,
			blockIndex: 1,
			offset: 0,
			mark: mark(),
		});
		await ann.mutation(api.bookmarks.deleteBookmark, { bookmarkId });
		const row = await t.run((ctx) => ctx.db.get(bookmarkId));
		expect(row?.deletedAt).toBeDefined();
		expect(row?.mark).toBeUndefined();
	});
});
