import { afterEach, expect, it } from "vitest";
import { db } from "../lib/db";
import {
	addCollectionBooks,
	mergeShelf,
	mergeStatuses,
} from "../lib/librarySync";

const ids = ["sync-1", "sync-2", "sync-3"];
afterEach(async () => {
	await db.books.bulkDelete(ids);
	await db.bookStatus.bulkDelete(ids);
});

it("rechecks dirty, current and cleared statuses in the write transaction", async () => {
	const entries = ids.map((bookId) => ({
		bookId,
		status: "reading" as const,
		statusUpdatedAt: 10,
	}));
	await mergeStatuses(db, entries, []);
	const old = await db.bookStatus.toArray();
	await db.bookStatus.update(ids[0], { status: "want", dirty: 1 });
	await db.bookStatus.update(ids[1], {
		status: "finished",
		syncedServerTime: 30,
	});
	await mergeStatuses(
		db,
		entries.map((r) => ({ ...r, status: null, statusUpdatedAt: 20 })),
		old,
	);
	expect((await db.bookStatus.bulkGet(ids)).map((row) => row?.status)).toEqual([
		"want",
		"finished",
		null,
	]);
});

it("protects a concurrent download and invalidates only superseded covers", async () => {
	const remote = ids.map((_id) => ({
		_id,
		title: "Title",
		updatedAt: 1,
		coverUpdatedAt: 2,
	}));
	const row = {
		bookId: ids[0],
		title: "Original",
		sectionCount: 5,
		parserVersion: "current",
		addedAt: 1,
		coverBlob: new Blob(["cover"]),
		coverVersion: 2,
	};
	await db.books.put(row);
	await mergeShelf(db, remote, []);
	expect(await db.books.get(ids[0])).toMatchObject({
		title: "Original",
		parserVersion: "current",
	});
	const snapshot = await db.books.toArray();
	await mergeShelf(db, remote, snapshot);
	expect((await db.books.get(ids[0]))?.coverBlob).toBeDefined();
	await mergeShelf(db, [{ ...remote[0], coverUpdatedAt: 3 }], snapshot);
	expect((await db.books.get(ids[0]))?.coverBlob).toBeUndefined();
	expect((await db.books.get(ids[1]))?.parserVersion).toBe("");
});

it("keeps newer details and a known language across stale shelf responses", async () => {
	const book = { _id: ids[0], title: "One", updatedAt: 1, language: "en" };
	await mergeShelf(db, [book], []);
	const snapshot = await db.books.toArray();
	await mergeShelf(
		db,
		[{ ...book, title: "Three", language: undefined, updatedAt: 3 }],
		snapshot,
	);
	await mergeShelf(
		db,
		[{ ...book, title: "Two", language: "de", updatedAt: 2 }],
		snapshot,
	);
	expect(await db.books.get(book._id)).toMatchObject({
		title: "Three",
		language: "en",
		detailsVersion: 3,
	});
	await db.books.delete(book._id);
	await mergeShelf(db, [{ ...book, title: "Four", updatedAt: 4 }], snapshot);
	expect(await db.books.get(book._id)).toBeUndefined();
});

it("deduplicates a bulk add and revives removed memberships with their original identity", async () => {
	const key = "bulk-test";
	const rows = db.collectionBooks.where("collectionKey").equals(key);
	try {
		await addCollectionBooks(db, key, [...ids, ...ids]);
		const before = await rows.toArray();
		expect(before).toHaveLength(ids.length);
		expect(before.every((row) => row.createSent === 0)).toBe(true);
		await db.collectionBooks.update(before[0].clientKey, {
			deletedAt: 10,
			dirty: 0,
			syncedServerTime: 10,
			convexId: "old",
		});
		await addCollectionBooks(db, key, ids);
		const after = await rows.toArray();
		expect(after).toHaveLength(ids.length);
		expect(after[0]).toMatchObject({
			clientKey: before[0].clientKey,
			deletedAt: undefined,
			dirty: 1,
			syncedServerTime: 10,
			convexId: "old",
		});
		expect(after[0].editedAt).toBeGreaterThan(before[0].editedAt ?? 0);
	} finally {
		await rows.delete();
	}
});
