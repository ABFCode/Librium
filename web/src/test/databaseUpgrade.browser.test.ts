import Dexie from "dexie";
import { expect, it } from "vitest";
import {
	activateUserDatabase,
	chaptersOf,
	db,
	forgetActiveUserDatabase,
	getLocalBlocks,
	removeLocalContent,
} from "../lib/db";

it("upgrades v11 offline data without a re-download or loss of pending edits", async () => {
	const user = crypto.randomUUID();
	const old = new Dexie(`librium:user:${user}`);
	old.version(11).stores({
		books: "bookId",
		sections: "[bookId+orderIndex], bookId",
		images: "[bookId+href], bookId",
		progress: "bookId",
		bookmarks: "clientKey, bookId",
		bookStatus: "bookId",
		collections: "clientKey",
		collectionBooks: "clientKey, collectionKey, bookId",
		pendingUploads: "bookId",
		settings: "key",
		bookPictures: "[bookId+sky+shape], bookId, drawnAt",
		contents: "bookId",
		answers: "key",
		textRules: "clientKey, bookId",
		highlights: "clientKey, bookId",
	});
	const bookId = "old";
	const blocks = [
		{ kind: "paragraph", inlines: [{ kind: "text", text: "Offline" }] },
	];
	await old
		.table("sections")
		.put({ bookId, orderIndex: 0, title: "Opening", depth: 0, blocks });
	await old.table("bookmarks").put({ bookId, clientKey: "key", dirty: 1 });
	await old
		.table("bookStatus")
		.put({ bookId, status: "want", editedAt: 1, dirty: 1 });
	old.close();
	activateUserDatabase(user);
	try {
		await db.open();
		expect(await db.contents.count()).toBe(0);
		expect(await db.bookStatus.where("dirty").equals(1).count()).toBe(1);
		expect(
			await db.bookmarks.where("[bookId+dirty]").equals([bookId, 1]).count(),
		).toBe(1);
		expect((await chaptersOf(bookId))[0].title).toBe("Opening");
		expect(await getLocalBlocks(bookId, 0)).toEqual(blocks);
		const other = `${bookId}-2`;
		await db.sections.put({
			bookId: other,
			orderIndex: 0,
			title: "Other",
			depth: 0,
			blocks,
		});
		await db.images.bulkPut(
			[bookId, other].map((id) => ({
				bookId: id,
				href: "cover",
				blob: new Blob(),
			})),
		);
		await removeLocalContent(bookId);
		expect(await getLocalBlocks(bookId, 0)).toBeNull();
		expect(await getLocalBlocks(other, 0)).toEqual(blocks);
		expect(await db.images.toCollection().primaryKeys()).toEqual([
			[other, "cover"],
		]);
		expect(await db.bookmarks.count()).toBe(1);
	} finally {
		forgetActiveUserDatabase();
		await old.delete();
	}
});
