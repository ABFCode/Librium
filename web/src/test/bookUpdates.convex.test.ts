import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { r2 } from "../../convex/r2";
import schema from "../../convex/schema";

// The file itself: who may replace it, how big it may be, and that no file is left
// behind and none deleted that is still a book's. See convex/bookUpdates.ts.

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const FIRST = "a".repeat(64);
const NEWER = "b".repeat(64);
const MB = 1024 * 1024;

// What is stored, by key.
let files: Map<string, number>;
beforeEach(() => {
	files = new Map();
	vi.useFakeTimers();
	vi.spyOn(r2, "generateUploadUrl").mockImplementation(
		async (key?: string) => ({ key: key ?? "", url: `https://files/${key}` }),
	);
	vi.spyOn(r2, "syncMetadata").mockResolvedValue(undefined as never);
	vi.spyOn(r2, "getMetadata").mockImplementation((async (
		_: unknown,
		key: string,
	) => (files.has(key) ? { size: files.get(key) } : null)) as never);
	vi.spyOn(r2, "deleteObject").mockImplementation((async (
		_: unknown,
		key: string,
	) => {
		files.delete(key);
	}) as never);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const setUp = async () => {
	const t = convexTest(schema, modules);
	const make = (externalId: string, contentHash: string, isBackedUp = true) =>
		t.run(async (ctx) => {
			const known = await ctx.db
				.query("users")
				.filter((q) => q.eq(q.field("externalId"), externalId))
				.first();
			const ownerId =
				known?._id ??
				(await ctx.db.insert("users", {
					authProvider: "better-auth",
					externalId,
					createdAt: 1,
				}));
			const bookId = await ctx.db.insert("books", {
				ownerId,
				title: `${externalId}'s`,
				contentHash,
				sectionCount: 10,
				fileSize: 60 * MB,
				createdAt: 1,
				updatedAt: 1,
			});
			const epubKey = `books/${bookId}/book.epub`;
			if (isBackedUp) {
				await ctx.db.patch(bookId, { epubKey });
				files.set(epubKey, 60 * MB);
			}
			return bookId;
		});
	const bookId = await make("ann", FIRST);
	const as = (name: string) => t.withIdentity({ subject: name });
	const start = (size = 70 * MB, hash = NEWER, name = "ann", id = bookId) =>
		as(name).mutation(api.bookUpdates.startUpdate, {
			bookId: id,
			contentHash: hash,
			fileSize: size,
		});
	const finish = (hash = NEWER, replaces = FIRST, name = "ann") =>
		as(name).action(api.bookUpdates.finishUpdate, {
			bookId,
			contentHash: hash,
			replaces,
			sectionCount: 12,
			fileName: "newer.epub",
		});
	const book = () => t.run((ctx) => ctx.db.get(bookId as Id<"books">));
	const later = async () => {
		vi.advanceTimersByTime(25 * 60 * 60 * 1000);
		await t.finishInProgressScheduledFunctions();
	};
	return { t, make, start, finish, book, later, bookId, as };
};
const newKey = (bookId: string, hash = NEWER) =>
	`books/${bookId}/book-${hash.slice(0, 16)}.epub`;

test("the newer file is the only one that is left, also a day later", async () => {
	const { start, finish, later, bookId, book } = await setUp();
	const { key } = await start();
	expect(key).toBe(newKey(bookId));
	// Until it is finished, the book has its file.
	files.set(key, 70 * MB);
	expect((await book())?.epubKey).toBe(`books/${bookId}/book.epub`);
	await finish();
	expect([...files.keys()]).toEqual([key]);
	expect(await book()).toMatchObject({ epubKey: key, fileSize: 70 * MB });
	// The same again, because the answer got lost.
	await finish();
	await later();
	expect([...files.keys()]).toEqual([key]);
});

test("an update that broke off leaves nothing, and the book as it was", async () => {
	const { start, later, bookId, book, finish } = await setUp();
	const { key } = await start();
	await expect(finish()).rejects.toThrow("Upload verification failed");
	files.set(key, 70 * MB);
	await later();
	expect([...files.keys()]).toEqual([`books/${bookId}/book.epub`]);
	expect((await book())?.contentHash).toBe(FIRST);
});

test("only the owner can do it", async () => {
	const { start, finish, make, bookId, t } = await setUp();
	await make("ben", "c".repeat(64));
	await expect(start(1, NEWER, "ben")).rejects.toThrow();
	files.set(newKey(bookId), 1);
	await expect(finish(NEWER, FIRST, "ben")).rejects.toThrow();
	await expect(
		t.mutation(api.bookUpdates.startUpdate, {
			bookId,
			contentHash: NEWER,
			fileSize: 1,
		}),
	).rejects.toThrow();
	// Nor did that touch a file.
	expect(files.has(`books/${bookId}/book.epub`)).toBe(true);
	expect(files.has(newKey(bookId))).toBe(true);
});

test("the newer file counts in place of the old one", async () => {
	const { t, start, finish, bookId, book } = await setUp();
	await t.run((ctx) =>
		ctx.db.insert("siteSettings", {
			signupsOpen: true,
			limitsOn: true,
			freeLimitBytes: 100 * MB,
			updatedAt: 1,
		} as never),
	);
	// 60 are in use, and 90 alone are not too much.
	const { key } = await start(90 * MB);
	// What counts is how big it really is.
	files.set(key, 120 * MB);
	await expect(finish()).rejects.toThrow("quota_exceeded");
	expect([...files.keys()]).toEqual([`books/${bookId}/book.epub`]);
	expect((await book())?.contentHash).toBe(FIRST);
	await expect(start(120 * MB)).rejects.toThrow("quota_exceeded");
	files.set(key, 90 * MB);
	await finish();
	expect(await book()).toMatchObject({ fileSize: 90 * MB, epubKey: key });
});

test("says why it can't be done", async () => {
	const { start, finish, make } = await setUp();
	const other = "c".repeat(64);
	await make("ann", other);
	await expect(start(1, other)).rejects.toThrow("in your library already");
	await expect(start(1, FIRST)).rejects.toThrow("has already");
	await expect(start(1, "../../x")).rejects.toThrow("Invalid content hash");
	const bare = await make("ann", "d".repeat(64), false);
	await expect(start(1, NEWER, "ann", bare)).rejects.toThrow("backed up yet");
	// Two devices at once: the second one is told, and its file is not kept.
	const { key } = await start();
	files.set(key, 1);
	await finish();
	const late = await start(1, "e".repeat(64));
	files.set(late.key, 1);
	await expect(finish("e".repeat(64), FIRST)).rejects.toThrow(
		"updated on another device",
	);
	expect(files.has(late.key)).toBe(false);
	expect(files.has(key)).toBe(true);
});

test("a deleted book takes the newer file with it", async () => {
	const { t, start, finish, bookId, as } = await setUp();
	const { key } = await start();
	files.set(key, 70 * MB);
	await finish();
	await as("ann").action(api.books.deleteBook, { bookId });
	expect([...files.keys()]).toEqual([]);
	expect(await t.query(internal.maintenance.isKeyAttached, { key })).toBe(
		false,
	);
});
