import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "vitest-browser-react";
import { useWaitingChanges } from "../hooks/useWaitingChanges";
import { db, type LocalProgress } from "../lib/db";
import { getSyncDeviceInfo } from "../lib/syncDevice";

const mocks = vi.hoisted(() => ({
	// What was sent, in order: the function's name and what it was given.
	sent: [] as [string, Record<string, unknown>][],
	answer: vi.fn(),
}));

vi.mock("convex/react", () => ({
	useMutation: (ref: unknown) => async (args: Record<string, unknown>) => {
		const name = getFunctionName(ref as never).split(":")[1];
		mocks.sent.push([name, args]);
		return mocks.answer(name, args);
	},
}));

type Args = Parameters<typeof useWaitingChanges>[0];
const books = (...ids: string[]) => ids.map((_id) => ({ _id }));
const entry = (bookId: string, placeUpdatedAt: number, share?: number) =>
	({
		bookId,
		placeUpdatedAt,
		lastBookFraction: share,
	}) as unknown as NonNullable<Args["entries"]>[number];
const place = (
	bookId: string,
	more: Partial<LocalProgress> = {},
): LocalProgress => ({
	bookId,
	sectionIndex: 3,
	blockIndex: 2,
	blockOffset: 0,
	sectionFraction: 0.5,
	editedAt: 10,
	dirty: 1,
	syncedServerTime: 5,
	...more,
});
const isClean = async (bookId: string) =>
	(await db.progress.get(bookId))?.dirty === 0;
const quiet = () => new Promise((resolve) => setTimeout(resolve, 150));

beforeEach(async () => {
	await Promise.all([db.progress.clear(), db.bookmarks.clear()]);
	mocks.sent = [];
	mocks.answer.mockReset();
	mocks.answer.mockImplementation((name: string) =>
		name === "createBookmark"
			? "server-id"
			: { accepted: true, serverTime: 50 },
	);
});

describe("useWaitingChanges", () => {
	it("sends the places of closed books, the last one read last", async () => {
		await db.progress.bulkPut([
			place("later", { editedAt: 20, bookFraction: 0.4 }),
			place("earlier", { editedAt: 10 }),
			place("sent", { dirty: 0 }),
		]);
		await renderHook(() =>
			useWaitingChanges({
				books: books("earlier", "later", "sent"),
				entries: [],
			}),
		);
		await expect.poll(() => isClean("later")).toBe(true);
		await quiet();
		expect(mocks.sent.map(([, args]) => args.bookId)).toEqual([
			"earlier",
			"later",
		]);
		expect(mocks.sent[1]).toEqual([
			"updateProgress",
			expect.objectContaining({
				lastSectionIndex: 3,
				lastBookFraction: 0.4,
				baseServerTime: 5,
			}),
		]);
	});

	it("takes the other place when it is refused", async () => {
		await db.progress.put(place("a"));
		mocks.answer.mockResolvedValue({
			accepted: false,
			serverTime: 60,
			lastSectionIndex: 9,
			lastBookFraction: 0.9,
		});
		await renderHook(() =>
			useWaitingChanges({ books: books("a"), entries: [] }),
		);
		await expect.poll(() => isClean("a")).toBe(true);
		expect(await db.progress.get("a")).toMatchObject({
			sectionIndex: 9,
			bookFraction: 0.9,
			syncedServerTime: 60,
		});
	});

	it("sends what is there when its turn comes, not what was there before", async () => {
		const mark = {
			sectionIndex: 1,
			blockIndex: 0,
			offset: 0,
			dirty: 1 as const,
		};
		await db.progress.bulkPut([
			place("a", { editedAt: 1 }),
			place("b", { editedAt: 2 }),
			place("c", { editedAt: 3 }),
		]);
		await db.bookmarks.put({
			...mark,
			clientKey: "1",
			bookId: "b",
			createdAt: 1,
		});
		let answerFirst = (_: unknown) => {};
		mocks.answer.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answerFirst = resolve;
				}),
		);
		await renderHook(() =>
			useWaitingChanges({ books: books("a", "b", "c"), entries: [] }),
		);
		await expect.poll(() => mocks.sent.length).toBe(1);
		// The first one hangs. Meanwhile someone reads on in the second book, whose
		// bookmark they remove, and the reader has sent the third.
		await db.progress.update("b", { sectionIndex: 8, editedAt: 30 });
		await db.progress.update("c", { dirty: 0 });
		await db.bookmarks.delete("1");
		answerFirst({ accepted: true, serverTime: 40 });
		await expect.poll(() => isClean("b")).toBe(true);
		await quiet();
		expect(
			mocks.sent.map(([, args]) => [args.bookId, args.lastSectionIndex]),
		).toEqual([
			["a", 3],
			["b", 8],
		]);
	});

	it("leaves it to the reader when another device saved a place meanwhile", async () => {
		await db.progress.bulkPut([place("a"), place("b")]);
		const own = getSyncDeviceInfo().id;
		await renderHook(() =>
			useWaitingChanges({
				books: books("a", "b"),
				entries: [
					{ ...entry("a", 9), placeDeviceId: "phone" },
					// Its own, whose answer never arrived.
					{ ...entry("b", 9), placeDeviceId: own },
				],
			}),
		);
		await expect.poll(() => isClean("b")).toBe(true);
		await quiet();
		expect(mocks.sent.map(([, args]) => args.bookId)).toEqual(["b"]);
		expect(await isClean("a")).toBe(false);
	});

	it("keeps quiet behind another tab", async () => {
		const state = vi.spyOn(document, "visibilityState", "get");
		state.mockReturnValue("hidden");
		await db.progress.put(place("a"));
		await renderHook(() =>
			useWaitingChanges({ books: books("a"), entries: [] }),
		);
		await quiet();
		expect(mocks.sent).toEqual([]);
		state.mockRestore();
		document.dispatchEvent(new Event("visibilitychange"));
		await expect.poll(() => isClean("a")).toBe(true);
	});

	it("puts bookmarks into the book they were made in", async () => {
		const mark = {
			sectionIndex: 1,
			blockIndex: 0,
			offset: 0,
			dirty: 1 as const,
		};
		await db.bookmarks.bulkPut([
			{ ...mark, clientKey: "1", bookId: "a", createdAt: 1 },
			{ ...mark, clientKey: "2", bookId: "b", createdAt: 2 },
			{ ...mark, clientKey: "3", bookId: "deleted", createdAt: 3 },
		]);
		await renderHook(() =>
			useWaitingChanges({ books: books("a", "b"), entries: [] }),
		);
		await expect.poll(async () => (await db.bookmarks.get("2"))?.dirty).toBe(0);
		expect(
			mocks.sent.map(([name, args]) => [name, args.bookId, args.clientKey]),
		).toEqual([
			["createBookmark", "a", "1"],
			["createBookmark", "b", "2"],
		]);
	});

	it("sends nothing before it is known which books there are", async () => {
		await db.progress.bulkPut([place("a"), place("deleted")]);
		const { rerender } = await renderHook(
			(props?: Args) =>
				useWaitingChanges(props ?? { books: undefined, entries: undefined }),
			{ initialProps: { books: undefined, entries: undefined } as Args },
		);
		await quiet();
		expect(mocks.sent).toEqual([]);
		await rerender({ books: books("a"), entries: [] });
		await expect.poll(() => isClean("a")).toBe(true);
		await quiet();
		expect(mocks.sent).toHaveLength(1);
		expect(await isClean("deleted")).toBe(false);
	});

	it("tries again after an error, and the others don't wait for it", async () => {
		await db.progress.bulkPut([
			place("a", { editedAt: 1 }),
			place("b", { editedAt: 2 }),
		]);
		mocks.answer.mockRejectedValueOnce(new Error("no connection"));
		await renderHook(() =>
			useWaitingChanges({ books: books("a", "b"), entries: [] }),
		);
		await expect.poll(() => isClean("b")).toBe(true);
		await expect.poll(() => isClean("a"), { timeout: 5000 }).toBe(true);
	});

	it("sends how much of the text was read when that comes later", async () => {
		const clean = { dirty: 0 as const, bookFraction: 0.3 };
		await db.progress.bulkPut([
			place("due", clean),
			place("known", clean),
			place("elsewhere", clean),
			place("uncounted", { dirty: 0 }),
		]);
		const args: Args = {
			books: books("due", "known", "elsewhere", "uncounted"),
			entries: [
				entry("due", 5),
				entry("known", 5, 0.3),
				// Another device has read on since.
				entry("elsewhere", 8),
				entry("uncounted", 5),
			],
		};
		await renderHook(() => useWaitingChanges(args));
		const due = (bookId: string) => [
			"setBookFraction",
			{ bookId, lastBookFraction: 0.3, serverTime: 5 },
		];
		await expect.poll(() => mocks.sent).toEqual([due("due")]);
		// Counted a moment later. The first is not sent again.
		await db.progress.update("uncounted", { bookFraction: 0.3 });
		await expect.poll(() => mocks.sent).toEqual([due("due"), due("uncounted")]);
		await quiet();
		expect(mocks.sent).toHaveLength(2);
	});
});
