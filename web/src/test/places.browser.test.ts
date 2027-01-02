import { beforeEach, describe, expect, it } from "vitest";
import {
	db,
	type LocalBookmark,
	type LocalHighlight,
	type LocalProgress,
	removeLocalContent,
	saveImportedBook,
} from "../lib/db";
import { mergeBookmarks } from "../lib/mergeRows";
import {
	describedPlaces,
	describeHere,
	highlightsHere,
	isNewerPlace,
	keepHere,
	makeMarker,
	numbersHere,
	progressHere,
	settleProgress,
} from "../lib/places";
import { sendBookmark, sendPlace } from "../lib/sendWaiting";

// Places on a device always count in the text that it has. See lib/places.ts.

const bookId = "growing";
const p = (text: string) => ({
	kind: "paragraph",
	inlines: [{ kind: "text", text }],
});
const DAYS = ["Monday", "Tuesday", "Friday", "Saturday", "Sunday"];
/** Another line in every place, as in a real book. */
const line = (n: number, i: number) =>
	`In chapter ${n} this is line ${i}, and ${n * 37 + i * 11} people sang on ${DAYS[(n * 3 + i) % 5]}.`;
const chapter = (n: number) => ({
	title: `Chapter ${n}`,
	depth: 0,
	blocks: Array.from({ length: 8 }, (_, i) => p(line(n, i))),
});
/** By the numbers of its chapters. */
const save = (
	chapters: number[],
	edition?: string,
	server?: Parameters<typeof saveImportedBook>[3],
) =>
	saveImportedBook(
		{
			bookId,
			title: "A growing book",
			edition,
			sections: chapters.map((n, orderIndex) => ({
				...chapter(n),
				orderIndex,
			})),
			images: [],
		},
		undefined,
		undefined,
		server,
	);
const OLD = [1, 2, 3, 4];
const NEW = [0, 1, 2, 3, 4, 5, 6];

const progress = (sectionIndex: number, blockIndex: number): LocalProgress => ({
	bookId,
	sectionIndex,
	blockIndex,
	blockOffset: 0.5,
	sectionFraction: 0.3,
	bookFraction: 0.6,
	editedAt: 5,
	dirty: 0,
	syncedServerTime: 5,
});
const bookmark = (
	clientKey: string,
	sectionIndex: number,
	blockIndex: number,
): LocalBookmark => ({
	clientKey,
	bookId,
	sectionIndex,
	blockIndex,
	offset: 0.2,
	createdAt: 1,
	dirty: 0,
	convexId: `id-${clientKey}`,
});
const highlight = (sectionIndex: number, block: number): LocalHighlight => ({
	clientKey: "h",
	bookId,
	sectionIndex,
	fromBlock: block,
	fromOffset: 13,
	toBlock: block,
	toOffset: 25,
	text: "this is line",
	before: `In chapter ${sectionIndex + 1} `,
	after: ` ${block}, and`,
	color: "amber",
	createdAt: 1,
	editedAt: 1,
	dirty: 0,
	syncedServerTime: 1,
});

beforeEach(async () => {
	await Promise.all(db.tables.map((table) => table.clear()));
});

describe("when a book gets another text", () => {
	it("every place goes along, also those from before there were words", async () => {
		await save(OLD);
		await db.progress.put(progress(2, 4));
		await db.bookmarks.bulkPut([bookmark("a", 0, 3), bookmark("b", 3, 7)]);
		await db.highlights.put(highlight(1, 5));
		await describeHere(db, bookId, undefined);
		await save(NEW, "newer");

		expect(await db.books.get(bookId)).toMatchObject({ edition: "newer" });
		expect(await db.progress.get(bookId)).toMatchObject({
			sectionIndex: 3,
			blockIndex: 4,
			blockOffset: 0.5,
			sectionFraction: 4.5 / 8,
			bookFraction: undefined,
			// Nobody read, so there is nothing to send.
			dirty: 0,
			syncedServerTime: 5,
			mark: { edition: "newer" },
		});
		expect(await db.bookmarks.get("a")).toMatchObject({
			sectionIndex: 1,
			blockIndex: 3,
			offset: 0.2,
		});
		expect(await db.bookmarks.get("b")).toMatchObject({
			sectionIndex: 4,
			blockIndex: 7,
		});
		expect(await db.highlights.get("h")).toMatchObject({
			sectionIndex: 2,
			fromBlock: 5,
			fromOffset: 13,
			toBlock: 5,
			toOffset: 25,
			edition: "newer",
		});
	});

	it("nothing moves when it is the same edition, read again", async () => {
		await save(OLD);
		await db.progress.put(progress(2, 4));
		await save(OLD);
		expect(await db.progress.get(bookId)).toEqual(progress(2, 4));
	});

	it("there and back again leads to where it was", async () => {
		await save(OLD);
		await db.progress.put(progress(2, 4));
		await db.highlights.put(highlight(1, 5));
		await describeHere(db, bookId, undefined);
		await save(NEW, "newer");
		await save(OLD);
		expect(await db.progress.get(bookId)).toMatchObject({
			sectionIndex: 2,
			blockIndex: 4,
			blockOffset: 0.5,
		});
		expect(await db.highlights.get("h")).toMatchObject(highlight(1, 5));
	});

	it("a place whose words are gone is near, and says so", async () => {
		await save(OLD);
		await db.bookmarks.put(bookmark("a", 1, 3));
		await describeHere(db, bookId, undefined);
		await save([1, 3, 4, 5], "newer");
		const row = await db.bookmarks.get("a");
		expect(row).toMatchObject({ isNear: true, offset: 0 });
		// Its words stay, and when they come back it is there again.
		await save(NEW, "newest");
		expect(await db.bookmarks.get("a")).toMatchObject({
			sectionIndex: 2,
			blockIndex: 3,
		});
		expect((await db.bookmarks.get("a"))?.isNear).toBeUndefined();
	});

	it("what was fetched without the text is looked up when that comes", async () => {
		await save(OLD);
		await removeLocalContent(bookId);
		const marker = {
			edition: "newer",
			text: line(3, 6),
			before: "",
			after: line(3, 7).slice(0, 40),
			progress: 0.5,
		};
		// It counts in the newer text already.
		await db.progress.put({ ...progress(3, 6), mark: marker });
		await save(NEW, "newer");
		expect(await db.progress.get(bookId)).toMatchObject({
			sectionIndex: 3,
			blockIndex: 6,
			bookFraction: 0.6,
		});
		// And then the old one comes, from a device that had nothing else.
		await removeLocalContent(bookId);
		await save(OLD);
		expect(await db.progress.get(bookId)).toMatchObject({
			sectionIndex: 2,
			blockIndex: 6,
		});
	});
});

describe("words for a place", () => {
	it("say which text, and are not for a place of another one", async () => {
		await save(OLD);
		const markerOf = makeMarker(db, bookId);
		const place = { sectionIndex: 2, blockIndex: 4, bookFraction: 0.6 };
		expect(await markerOf(place, undefined)).toMatchObject({
			edition: undefined,
			text: line(3, 4),
			progress: 0.6,
			chapter: "Chapter 3",
		});
		await save(NEW, "newer");
		expect(await markerOf(place, undefined)).toBeNull();
		expect(await markerOf(place, "newer")).toMatchObject({
			edition: "newer",
			chapter: "Chapter 2",
		});
		await removeLocalContent(bookId);
		expect(await markerOf(place, "newer")).toBeUndefined();
	});

	it("are given to all that have none", async () => {
		await save(OLD);
		await db.progress.put(progress(2, 4));
		await db.bookmarks.bulkPut([
			bookmark("a", 0, 3),
			{ ...bookmark("gone", 0, 1), deletedAt: 3 },
		]);
		const places = await describedPlaces(db, bookId);
		expect(places.progress?.mark?.text).toContain("chapter 3 this is line 4");
		expect(places.bookmarks.map((row) => row.mark?.text)).toEqual([
			expect.stringContaining("chapter 1 this is line 3"),
		]);
	});
});

describe("places from another device", () => {
	const words = (n: number, i: number, edition?: string) => ({
		edition,
		text: line(n, i),
		before: "",
		after: line(n, i + 1).slice(0, 40),
		progress: 0.5,
		chapter: `Chapter ${n}`,
	});

	it("are turned into the numbers of the text here, in both directions", async () => {
		await save(NEW, "newer");
		expect(
			await progressHere(db, { ...progress(2, 4), mark: words(3, 4) }),
		).toMatchObject({ sectionIndex: 3, blockIndex: 4, syncedServerTime: 5 });
		await save(OLD);
		expect(
			await progressHere(db, { ...progress(3, 4), mark: words(3, 4, "newer") }),
		).toMatchObject({ sectionIndex: 2, blockIndex: 4 });
		// Nothing to do, and nothing done.
		const same = { ...progress(2, 4), mark: words(3, 4) };
		expect(await progressHere(db, same)).toBe(same);
	});

	it("are kept as bookmarks and highlights at the right words", async () => {
		await save(NEW, "newer");
		const remote = [
			{ ...bookmark("a", 0, 3), _id: "id-a", mark: words(1, 3) },
			{ ...bookmark("b", 5, 2), _id: "id-b", mark: words(5, 2, "newer") },
			{
				...bookmark("c", 1, 1),
				_id: "id-c",
				mark: { ...words(99, 1), after: "", chapter: undefined },
			},
		];
		await mergeBookmarks(db, await numbersHere(db, bookId, remote), [], bookId);
		const rows = await db.bookmarks.orderBy("clientKey").toArray();
		expect(rows.map((row) => [row.sectionIndex, row.blockIndex])).toEqual([
			[1, 3],
			[5, 2],
			[expect.any(Number), expect.any(Number)],
		]);
		expect(rows.map((row) => row.isNear)).toEqual([undefined, undefined, true]);
		const [found] = await highlightsHere(db, bookId, [highlight(1, 5)]);
		expect(found).toMatchObject({
			sectionIndex: 2,
			fromBlock: 5,
			fromOffset: 13,
			edition: "newer",
		});
	});
});

describe("places that a Librium from before they had words left here", () => {
	const words = (n: number, i: number, edition?: string) => ({
		edition,
		text: line(n, i),
		before: line(n, i - 1).slice(-40),
		after: line(n, i + 1).slice(0, 40),
		progress: 0.5,
		chapter: `Chapter ${n}`,
	});

	it("give way to the server's, as they can count in any text", async () => {
		await save(OLD);
		// Chapter 1, in the numbers of the newer file. Here that is another chapter.
		await db.progress.put(progress(1, 4));
		await db.bookmarks.put(bookmark("a", 1, 4));
		await save(NEW, "newer");
		const here = await db.progress.get(bookId);
		expect(here?.mark).toBeUndefined();
		const from = { ...progress(1, 4), mark: words(1, 4, "newer") };
		expect(here && isNewerPlace(from, here)).toBe(true);
		// Not once it has its words, nor over what was read here since.
		expect(isNewerPlace(from, from)).toBe(false);
		expect(isNewerPlace(from, { ...progress(5, 1), dirty: 1 })).toBe(false);

		const remote = {
			_id: "id-a",
			clientKey: "a",
			sectionIndex: 0,
			blockIndex: 4,
			offset: 0.2,
			createdAt: 1,
			mark: words(1, 4),
		};
		const merge = async () =>
			mergeBookmarks(
				db,
				await numbersHere(db, bookId, [remote]),
				await db.bookmarks.toArray(),
				bookId,
			);
		await merge();
		const row = await db.bookmarks.get("a");
		expect(row).toMatchObject({
			sectionIndex: 1,
			blockIndex: 4,
			offset: 0.2,
			mark: { edition: "newer" },
		});
		expect(row?.isNear).toBeUndefined();
		await merge();
		expect(await db.bookmarks.get("a")).toEqual(row);
	});

	it("get the server's words with the newer text, and go on with those", async () => {
		await save(OLD);
		// The library downloads the newer file. No reader is open that would ask.
		await db.progress.put(progress(1, 4));
		await db.bookmarks.bulkPut([bookmark("a", 1, 4), bookmark("b", 2, 2)]);
		const server = {
			current: {
				lastSectionIndex: 1,
				lastBlockIndex: 4,
				progressUpdatedAt: 5,
				mark: words(1, 4, "newer"),
			},
			bookmarks: [
				{
					_id: "id-a",
					clientKey: "a",
					sectionIndex: 0,
					blockIndex: 4,
					offset: 0.2,
					createdAt: 1,
					mark: words(1, 4),
				},
			],
		};
		await save(NEW, "newer", server);
		const places = async () => [
			await db.progress.get(bookId),
			await db.bookmarks.get("a"),
		];
		const at = (edition: string, sectionIndex: number) => ({
			sectionIndex,
			blockIndex: 4,
			mark: { edition, text: line(1, 4) },
		});
		expect(await places()).toMatchObject([at("newer", 1), at("newer", 1)]);
		// One that the server has no words for still waits for them.
		expect((await db.bookmarks.get("b"))?.mark).toBeUndefined();
		// Then a newer one yet, for which this device gives words to all that have none.
		await describeHere(db, bookId, "newer");
		await save([8, 9, ...NEW], "newest");
		expect(await places()).toMatchObject([at("newest", 3), at("newest", 3)]);
		expect((await db.bookmarks.get("a"))?.isNear).toBeUndefined();
	});

	it("aren't replaced by the server's when they were read here since", async () => {
		await save(OLD);
		await db.progress.put({ ...progress(2, 4), dirty: 1 });
		await save(NEW, "newer", {
			current: {
				lastSectionIndex: 1,
				lastBlockIndex: 4,
				progressUpdatedAt: 9,
				mark: words(1, 4, "newer"),
			},
			bookmarks: [],
		});
		expect(await db.progress.get(bookId)).toMatchObject({
			sectionIndex: 3,
			dirty: 1,
			syncedServerTime: 5,
		});
	});

	it("are sent also when the text was removed from this device", async () => {
		await save(OLD);
		await db.progress.put({ ...progress(2, 4), dirty: 1 });
		await removeLocalContent(bookId);
		const sent: object[] = [];
		const answer = (args: object) => {
			sent.push(args);
			return Promise.resolve({ accepted: true, serverTime: 9, ...args });
		};
		expect(await sendPlace(db, bookId, answer as never)).toBe(true);
		expect(sent).toMatchObject([{ mark: undefined, knowsEditions: true }]);
		expect((await db.progress.get(bookId))?.dirty).toBe(0);
	});

	it("count in the text that is here when they were read in it", async () => {
		await save(OLD);
		await db.progress.put({ ...progress(2, 4), dirty: 1 });
		await db.bookmarks.put({
			...bookmark("a", 1, 3),
			convexId: undefined,
			dirty: 1,
		});
		await save(NEW, "newer");
		expect(await db.progress.get(bookId)).toMatchObject({
			sectionIndex: 3,
			blockIndex: 4,
			dirty: 1,
		});
		expect(await db.bookmarks.get("a")).toMatchObject({
			sectionIndex: 2,
			blockIndex: 3,
		});
	});

	it("are sent with their words", async () => {
		await save(OLD);
		await db.progress.put({ ...progress(2, 4), dirty: 1 });
		await db.bookmarks.put({
			...bookmark("a", 1, 3),
			convexId: undefined,
			dirty: 1,
		});
		const sent: { mark?: object }[] = [];
		const answer = (args: { mark?: object }) => {
			sent.push(args);
			return Promise.resolve({ accepted: true, serverTime: 9, ...args });
		};
		await sendPlace(db, bookId, answer as never);
		await sendBookmark(db, "a", { create: answer } as never);
		expect(sent).toMatchObject([
			{ mark: { text: line(3, 4) } },
			{ mark: { text: line(2, 3) } },
		]);
		expect(await db.progress.get(bookId)).toMatchObject({
			dirty: 0,
			mark: { text: line(3, 4) },
		});
	});
});

describe("when the text is replaced while a place is looked up", () => {
	it("the place is looked up again, in the text that is here then", async () => {
		await save(OLD);
		const from = {
			...progress(2, 4),
			syncedServerTime: 9,
			mark: {
				edition: undefined,
				text: line(3, 4),
				before: "",
				after: line(3, 5).slice(0, 40),
				progress: 0.5,
			},
		};
		let looks = 0;
		await keepHere(
			db,
			bookId,
			db.progress,
			async () => {
				const found = await progressHere(db, from);
				if (++looks === 1) {
					await save(NEW, "newer");
				}
				return found;
			},
			(found) => db.progress.put(found),
		);
		expect(looks).toBe(2);
		expect(await db.progress.get(bookId)).toMatchObject({
			sectionIndex: 3,
			blockIndex: 4,
			mark: { edition: "newer" },
		});
	});

	it("one that slipped through is put right, and stays to be sent", async () => {
		await save(NEW, "newer");
		const astray = {
			...progress(2, 4),
			dirty: 1 as const,
			mark: {
				edition: undefined,
				text: line(3, 4),
				before: "",
				after: line(3, 5).slice(0, 40),
				progress: 0.1,
			},
		};
		await db.progress.put(astray);
		await settleProgress(db, bookId);
		const row = await db.progress.get(bookId);
		expect(row).toMatchObject({
			sectionIndex: 3,
			blockIndex: 4,
			dirty: 1,
			syncedServerTime: 5,
			mark: { edition: "newer" },
		});
		// As far into the book as it is now, should the words be gone one day.
		expect(row?.mark?.progress).toBeCloseTo((3 * 8 + 4) / 56, 1);
		await settleProgress(db, bookId);
		expect(await db.progress.get(bookId)).toEqual(row);
	});
});
