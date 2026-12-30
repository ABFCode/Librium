import { beforeEach, expect, it } from "vitest";
import { db } from "../lib/db";
import {
	mergeBookmarks,
	mergeCollections,
	mergeMemberships,
	mergeRows,
} from "../lib/mergeRows";

beforeEach(async () => {
	await Promise.all([
		db.bookmarks.clear(),
		db.collections.clear(),
		db.collectionBooks.clear(),
		db.textRules.clear(),
	]);
});

const shelf = {
	_id: "s",
	clientKey: "shelf",
	name: "Favorites",
	createdAt: 1,
	updatedAt: 5,
};
const member = {
	_id: "m",
	clientKey: "remote",
	collectionId: "s",
	bookId: "b",
	createdAt: 1,
	updatedAt: 5,
};

it("keeps a concurrent local bookmark rename and a newer label during a full refresh", async () => {
	const list = Array.from({ length: 60 }, (_, i) => ({
		_id: String(i),
		clientKey: `key${i}`,
		sectionIndex: i,
		blockIndex: 0,
		offset: 0,
		createdAt: 10,
		labelUpdatedAt: 1,
	}));
	await mergeBookmarks(db, list, [], "book");
	const snapshot = await db.bookmarks.toArray();
	await db.bookmarks.update("key0", {
		label: "mine",
		dirty: 1,
		renameKey: "edit",
	});
	await db.bookmarks.update("key1", { label: "newest", labelServerTime: 5 });
	await mergeBookmarks(
		db,
		list.map((row) => ({ ...row, label: "theirs", labelUpdatedAt: 2 })),
		snapshot,
		"book",
	);
	expect(
		(await db.bookmarks.bulkGet(["key0", "key1", "key2"])).map(
			(row) => row?.label,
		),
	).toEqual(["mine", "newest", "theirs"]);
	await mergeBookmarks(db, list, [], "book");
	expect(await db.bookmarks.get("key0")).toMatchObject({
		label: "mine",
		dirty: 1,
	});
});

it("preserves edits made after a collection and a membership were sent", async () => {
	await db.collections.put({
		clientKey: "shelf",
		name: "first",
		createdAt: 1,
		nameEditedAt: 1,
		dirty: 1,
		createSent: 1,
	});
	const snapshot = await db.collections.toArray();
	await db.collections.update("shelf", { name: "renamed", nameEditedAt: 2 });
	await mergeCollections(db, [{ ...shelf, createdServerTime: 3 }], snapshot);
	const shelves = await db.collections.toArray();
	expect(shelves[0]).toMatchObject({
		name: "renamed",
		convexId: "s",
		dirty: 1,
		syncedServerTime: 3,
	});
	await db.collectionBooks.put({
		clientKey: "local",
		collectionKey: "shelf",
		bookId: "b",
		createdAt: 1,
		dirty: 1,
	});
	const before = await db.collectionBooks.toArray();
	await db.collectionBooks.update("local", { deletedAt: 3, editedAt: 3 });
	await mergeMemberships(db, [member], before, shelves);
	expect(await db.collectionBooks.toArray()).toMatchObject([
		{ clientKey: "local", convexId: "m", dirty: 1, deletedAt: 3 },
	]);
});

it("rechecks the surviving twin and skips a stale remote removal", async () => {
	await mergeCollections(db, [shelf], []);
	const shelves = await db.collections.toArray();
	await mergeMemberships(db, [member], [], shelves);
	const [row] = await db.collectionBooks.toArray();
	await db.collectionBooks.put({
		...row,
		clientKey: "other",
		editedAt: 7,
		dirty: 1,
	});
	const twins = await db.collectionBooks.toArray();
	await db.collectionBooks.update("remote", { editedAt: 10, dirty: 1 });
	await mergeMemberships(db, [member], twins, shelves);
	await mergeMemberships(
		db,
		[{ ...member, updatedAt: 8, deletedAt: 8 }],
		[row],
		shelves,
	);
	expect(await db.collectionBooks.toArray()).toMatchObject([
		{ clientKey: "remote", dirty: 1, editedAt: 10, deletedAt: undefined },
	]);
});

it("protects a dirty correction but accepts a newer server deletion", async () => {
	const rule = { clientKey: "r", createdAt: 1, updatedAt: 2 };
	const take = () => ({
		bookId: "b",
		find: "Lin",
		replace: "Linn",
		isLine: false,
	});
	await mergeRows(db.textRules, [rule], [], take);
	const snapshot = await db.textRules.toArray();
	await db.textRules.update("r", { dirty: 1, editedAt: 7, replace: "Lynn" });
	await mergeRows(db.textRules, [{ ...rule, updatedAt: 3 }], snapshot, take);
	expect(await db.textRules.get("r")).toMatchObject({
		dirty: 1,
		replace: "Lynn",
	});
	await mergeRows(
		db.textRules,
		[{ ...rule, updatedAt: 4, deletedAt: 4 }],
		snapshot,
		take,
	);
	expect(await db.textRules.get("r")).toMatchObject({
		dirty: 0,
		editedAt: 7,
		deletedAt: 4,
		syncedServerTime: 4,
	});
});
