import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "vitest-browser-react";
import { useBookmarkSync } from "../hooks/useBookmarkSync";
import { db } from "../lib/db";

const mocks = vi.hoisted(() => ({
	createBookmark: vi.fn(),
	renameBookmark: vi.fn(),
	deleteBookmark: vi.fn(),
	// Swapped per test: the remote listByUserBook result the hook sees.
	remote: undefined as undefined | Record<string, unknown>[],
}));

vi.mock("convex/react", async () => {
	const { getFunctionName } = await import("convex/server");
	const { api } = await import("../../convex/_generated/api");
	const nameOf = (ref: unknown) => getFunctionName(ref as never);
	return {
		useQuery: () => mocks.remote,
		useMutation: (ref: unknown) =>
			({
				[nameOf(api.bookmarks.createBookmark)]: mocks.createBookmark,
				[nameOf(api.bookmarks.renameBookmark)]: mocks.renameBookmark,
				[nameOf(api.bookmarks.deleteBookmark)]: mocks.deleteBookmark,
			})[nameOf(ref)],
	};
});

beforeEach(async () => {
	await db.bookmarks.clear();
	mocks.createBookmark.mockReset();
	mocks.renameBookmark.mockReset();
	mocks.deleteBookmark.mockReset();
	mocks.deleteBookmark.mockResolvedValue(undefined);
	mocks.remote = undefined;
});

describe("useBookmarkSync in-flight operations", () => {
	it("pushes a delete that lands while its create request is in flight", async () => {
		let resolveCreate: (id: string) => void = () => {};
		mocks.createBookmark.mockImplementation(
			() =>
				new Promise<string>((resolve) => {
					resolveCreate = resolve;
				}),
		);
		const { result } = await renderHook(() =>
			useBookmarkSync({ bookId: "book_a", canQuery: true }),
		);

		const clientKey = await result.current.createBookmark({
			sectionIndex: 1,
			blockIndex: 2,
			offset: 0.25,
		});
		expect(clientKey).toEqual(expect.any(String));
		await expect.poll(() => mocks.createBookmark.mock.calls.length).toBe(1);
		const local = await db.bookmarks.toCollection().first();
		expect(local).toBeDefined();
		expect(
			await result.current.deleteBookmark(local?.clientKey ?? "missing"),
		).toBe(true);
		resolveCreate("bookmark_1");

		await expect.poll(() => mocks.deleteBookmark.mock.calls.length).toBe(1);
		expect(mocks.deleteBookmark).toHaveBeenCalledWith({
			bookmarkId: "bookmark_1",
		});
		// The pushed delete keeps a clean local tombstone (resurrection guard);
		// the merge purges it once the server-side tombstone is observed.
		await expect
			.poll(async () => (await db.bookmarks.toCollection().first())?.dirty)
			.toBe(0);
		const tombstone = await db.bookmarks.toCollection().first();
		expect(tombstone?.deletedAt).toBeGreaterThan(0);
	});

	it("a delete during an in-flight create is not resurrected when the create lands", async () => {
		let resolveCreate: (id: string) => void = () => {};
		mocks.createBookmark.mockImplementation(
			() =>
				new Promise<string>((resolve) => {
					resolveCreate = resolve;
				}),
		);
		// The server list has loaded and does not contain the bookmark yet: the
		// create is still travelling.
		mocks.remote = [];
		const { result, rerender } = await renderHook(() =>
			useBookmarkSync({ bookId: "book_inflight", canQuery: true }),
		);

		const clientKey = await result.current.createBookmark({
			sectionIndex: 3,
			blockIndex: 0,
			offset: 0,
		});
		await expect.poll(() => mocks.createBookmark.mock.calls.length).toBe(1);
		await result.current.deleteBookmark(clientKey ?? "missing");
		// Give the merge a chance to run against the stale (empty) server list.
		// It must not conclude "never landed" and drop the tombstone.
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(
			(await db.bookmarks.get(clientKey ?? ""))?.deletedAt,
		).toBeGreaterThan(0);

		// The create lands. Convex reflects a mutation in query results before
		// resolving it, so the server list shows the bookmark alive first.
		mocks.remote = [
			{
				_id: "bm_inflight_1",
				clientKey,
				sectionIndex: 3,
				blockIndex: 0,
				offset: 0,
				createdAt: 111,
			},
		];
		resolveCreate("bm_inflight_1");
		await rerender();

		await expect.poll(() => mocks.deleteBookmark.mock.calls.length).toBe(1);
		expect(mocks.deleteBookmark).toHaveBeenCalledWith({
			bookmarkId: "bm_inflight_1",
		});
		expect(result.current.bookmarks).toHaveLength(0);
	});

	it("keeps to its own book when others have bookmarks waiting too", async () => {
		mocks.createBookmark.mockImplementation(
			async ({ clientKey }: { clientKey: string }) => `server-${clientKey}`,
		);
		const waiting = { sectionIndex: 1, blockIndex: 2, offset: 0, dirty: 1 };
		await db.bookmarks.bulkPut([
			{ ...waiting, dirty: 1, clientKey: "a1", bookId: "book_a", createdAt: 1 },
			{ ...waiting, dirty: 1, clientKey: "b1", bookId: "book_b", createdAt: 2 },
		]);
		await renderHook(() =>
			useBookmarkSync({ bookId: "book_b", canQuery: true }),
		);
		await expect
			.poll(async () => (await db.bookmarks.get("b1"))?.dirty)
			.toBe(0);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(
			mocks.createBookmark.mock.calls.map(([{ bookId, clientKey }]) => [
				bookId,
				clientKey,
			]),
		).toEqual([["book_b", "b1"]]);
		expect((await db.bookmarks.get("a1"))?.dirty).toBe(1);
	});

	it("a create that was never sent is dropped locally when deleted", async () => {
		// Nothing was pushed, so there is nothing to undo on the server.
		const { result } = await renderHook(() =>
			useBookmarkSync({ bookId: "book_unsent", canQuery: false }),
		);
		const clientKey = await result.current.createBookmark({
			sectionIndex: 1,
			blockIndex: 0,
			offset: 0,
		});
		await result.current.deleteBookmark(clientKey ?? "missing");
		await expect.poll(() => result.current.bookmarks).toHaveLength(0);
		await renderHook(() =>
			useBookmarkSync({ bookId: "book_unsent", canQuery: true }),
		);
		await expect
			.poll(async () => await db.bookmarks.get(clientKey ?? ""))
			.toBeUndefined();
		expect(mocks.createBookmark).not.toHaveBeenCalled();
	});

	it("a deleted create whose response was lost is resolved by resending it", async () => {
		// The create was sent in an earlier page life; its response never came
		// back, so there is no server id to delete by.
		await db.bookmarks.put({
			clientKey: "lost-response",
			bookId: "book_lost",
			sectionIndex: 1,
			blockIndex: 0,
			offset: 0,
			createdAt: 1,
			deletedAt: 2,
			dirty: 1,
			createSent: 1,
		});
		mocks.remote = [];
		mocks.createBookmark.mockImplementation(async () => {
			mocks.remote = [
				{
					_id: "bm_lost_1",
					clientKey: "lost-response",
					sectionIndex: 1,
					blockIndex: 0,
					offset: 0,
					createdAt: 1,
				},
			];
			return "bm_lost_1";
		});
		await renderHook(() =>
			useBookmarkSync({ bookId: "book_lost", canQuery: true }),
		);

		// The idempotent create returns the server id, then the delete follows.
		await expect.poll(() => mocks.deleteBookmark.mock.calls.length).toBe(1);
		expect(mocks.createBookmark).toHaveBeenCalledWith(
			expect.objectContaining({ clientKey: "lost-response" }),
		);
		expect(mocks.deleteBookmark).toHaveBeenCalledWith({
			bookmarkId: "bm_lost_1",
		});
	});
});

describe("useBookmarkSync delete resurrection", () => {
	it("a pushed delete survives a stale remote emission that still lists the bookmark alive", async () => {
		mocks.createBookmark.mockResolvedValue("bm_stale_1");
		const { result, rerender } = await renderHook(() =>
			useBookmarkSync({ bookId: "book_stale", canQuery: true }),
		);
		const clientKey = await result.current.createBookmark({
			sectionIndex: 2,
			blockIndex: 1,
			offset: 0.5,
		});
		await expect
			.poll(async () => (await db.bookmarks.get(clientKey ?? ""))?.convexId)
			.toBe("bm_stale_1");

		await result.current.deleteBookmark(clientKey ?? "missing");
		await expect.poll(() => mocks.deleteBookmark.mock.calls.length).toBe(1);
		// The tombstone is kept (clean) until the merge sees the server-side
		// tombstone — deleting it now would open the resurrection window.
		await expect
			.poll(async () => (await db.bookmarks.get(clientKey ?? ""))?.dirty)
			.toBe(0);
		expect(
			(await db.bookmarks.get(clientKey ?? ""))?.deletedAt,
		).toBeGreaterThan(0);

		// A STALE emission from before the delete: the bookmark is still alive
		// in it. It must not resurrect — neither in the durable store nor in
		// the rendered list.
		mocks.remote = [
			{
				_id: "bm_stale_1",
				clientKey,
				sectionIndex: 2,
				blockIndex: 1,
				offset: 0.5,
				createdAt: 111,
			},
		];
		await rerender();
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(result.current.bookmarks).toHaveLength(0);
		expect(
			(await db.bookmarks.get(clientKey ?? ""))?.deletedAt,
		).toBeGreaterThan(0);

		// The fresh emission carries the server-side tombstone. The local one stays:
		// a tab with a stale list would bring back a missing row.
		mocks.remote = [
			{
				_id: "bm_stale_1",
				clientKey,
				sectionIndex: 2,
				blockIndex: 1,
				offset: 0.5,
				createdAt: 111,
				deletedAt: 222,
			},
		];
		await rerender();
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(await db.bookmarks.get(clientKey ?? "")).toMatchObject({
			dirty: 0,
			deletedAt: expect.any(Number),
		});
		expect(result.current.bookmarks).toHaveLength(0);
	});
});

describe("useBookmarkSync renames", () => {
	const remoteRow = (extra: Record<string, unknown> = {}) => ({
		_id: "bm_1",
		clientKey: "key_1",
		sectionIndex: 1,
		blockIndex: 0,
		offset: 0,
		createdAt: 1,
		...extra,
	});
	const syncedRow = {
		clientKey: "key_1",
		bookId: "book_r",
		sectionIndex: 1,
		blockIndex: 0,
		offset: 0,
		label: "Old",
		createdAt: 1,
		dirty: 0 as const,
		convexId: "bm_1",
	};
	const render = (canQuery = true) =>
		renderHook(() => useBookmarkSync({ bookId: "book_r", canQuery }));
	const row = () => db.bookmarks.get("key_1");
	const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

	it("changes the one bookmark in place, and an older list can't undo it", async () => {
		await db.bookmarks.put(syncedRow);
		mocks.remote = [remoteRow({ label: "Old" })];
		mocks.renameBookmark.mockResolvedValue({
			accepted: true,
			serverTime: 50,
			label: "New",
		});
		const { result, rerender } = await render();
		expect(await result.current.renameBookmark("key_1", "New")).toBe(true);
		await expect.poll(async () => (await row())?.dirty).toBe(0);
		expect(mocks.renameBookmark).toHaveBeenCalledExactlyOnceWith({
			bookmarkId: "bm_1",
			label: "New",
			baseServerTime: 0,
			deviceId: expect.any(String),
			edit: expect.any(Number),
		});
		expect(mocks.createBookmark).not.toHaveBeenCalled();
		expect(mocks.deleteBookmark).not.toHaveBeenCalled();

		mocks.remote = [remoteRow({ label: "Old" })];
		await rerender();
		await settle();
		expect(result.current.bookmarks?.map((b) => b.label)).toEqual(["New"]);
	});

	it("takes over a rename made on another device", async () => {
		await db.bookmarks.put(syncedRow);
		mocks.remote = [remoteRow({ label: "Theirs", labelUpdatedAt: 70 })];
		const { result } = await render();
		await expect
			.poll(() => result.current.bookmarks?.map((b) => b.label))
			.toEqual(["Theirs"]);
		expect((await row())?.labelServerTime).toBe(70);
		expect(mocks.renameBookmark).not.toHaveBeenCalled();
	});

	it("gives way when another device's rename reached the server first", async () => {
		await db.bookmarks.put(syncedRow);
		mocks.renameBookmark.mockResolvedValue({
			accepted: false,
			serverTime: 80,
			label: "Theirs",
		});
		const { result } = await render();
		await result.current.renameBookmark("key_1", "Mine");
		await expect.poll(async () => (await row())?.dirty).toBe(0);
		expect(await row()).toMatchObject({ label: "Theirs", labelServerTime: 80 });
	});

	it("sends a second rename made while the first is on its way", async () => {
		await db.bookmarks.put(syncedRow);
		let answerFirst: (value: unknown) => void = () => {};
		mocks.renameBookmark
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						answerFirst = resolve;
					}),
			)
			.mockResolvedValueOnce({ accepted: true, serverTime: 91, label: "B" });
		const { result } = await render();
		await result.current.renameBookmark("key_1", "A");
		await expect.poll(() => mocks.renameBookmark.mock.calls.length).toBe(1);
		await result.current.renameBookmark("key_1", "B");
		answerFirst({ accepted: true, serverTime: 90, label: "A" });
		await expect.poll(() => mocks.renameBookmark.mock.calls.length).toBe(2);
		expect(mocks.renameBookmark.mock.calls[1][0]).toMatchObject({
			label: "B",
			baseServerTime: 90,
		});
		await expect.poll(async () => (await row())?.dirty).toBe(0);
		expect((await row())?.label).toBe("B");
	});

	it("sends a rename made while the bookmark itself is on its way", async () => {
		let answerCreate: (id: string) => void = () => {};
		mocks.createBookmark.mockImplementation(
			() =>
				new Promise<string>((resolve) => {
					answerCreate = resolve;
				}),
		);
		mocks.renameBookmark.mockResolvedValue({
			accepted: true,
			serverTime: 50,
			label: "New",
		});
		mocks.remote = [];
		const { result, rerender } = await render();
		const key =
			(await result.current.createBookmark({
				sectionIndex: 1,
				blockIndex: 0,
				offset: 0,
			})) ?? "";
		await expect.poll(() => mocks.createBookmark.mock.calls.length).toBe(1);
		await result.current.renameBookmark(key, "New");
		// The list shows it, without the new label, before the answer arrives.
		mocks.remote = [remoteRow({ clientKey: key })];
		await rerender();
		await settle();
		expect((await db.bookmarks.get(key))?.dirty).toBe(1);
		answerCreate("bm_1");
		await expect.poll(async () => (await db.bookmarks.get(key))?.dirty).toBe(0);
		expect(mocks.renameBookmark).toHaveBeenCalledWith(
			expect.objectContaining({ bookmarkId: "bm_1", label: "New" }),
		);
		expect(result.current.bookmarks?.map((b) => b.label)).toEqual(["New"]);
	});

	it("sends a bookmark made and renamed offline once, with its new label", async () => {
		await db.bookmarks.put({
			...syncedRow,
			convexId: undefined,
			label: "New",
			dirty: 1,
			renameKey: "offline",
		});
		mocks.createBookmark.mockResolvedValue("bm_1");
		await render();
		await expect.poll(async () => (await row())?.dirty).toBe(0);
		expect(mocks.createBookmark).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ label: "New" }),
		);
		expect(mocks.renameBookmark).not.toHaveBeenCalled();
	});

	it("still renames when the first send's answer was lost", async () => {
		await db.bookmarks.put({
			...syncedRow,
			convexId: undefined,
			label: "New",
			dirty: 1,
			createSent: 1,
			renameKey: "after-lost-answer",
		});
		// Finds the bookmark already there and leaves its label alone.
		mocks.createBookmark.mockResolvedValue("bm_1");
		mocks.renameBookmark.mockResolvedValue({
			accepted: true,
			serverTime: 50,
			label: "New",
		});
		await render();
		await expect.poll(async () => (await row())?.dirty).toBe(0);
		expect(mocks.renameBookmark).toHaveBeenCalledWith(
			expect.objectContaining({ bookmarkId: "bm_1", label: "New" }),
		);
	});

	it("deletes a bookmark renamed just before, and can't rename a deleted one", async () => {
		await db.bookmarks.put(syncedRow);
		let answerRename: (value: unknown) => void = () => {};
		mocks.renameBookmark.mockImplementation(
			() =>
				new Promise((resolve) => {
					answerRename = resolve;
				}),
		);
		const { result } = await render();
		await result.current.renameBookmark("key_1", "New");
		await expect.poll(() => mocks.renameBookmark.mock.calls.length).toBe(1);
		await result.current.deleteBookmark("key_1");
		expect(await result.current.renameBookmark("key_1", "Again")).toBe(false);
		answerRename({ accepted: true, serverTime: 50, label: "New" });
		await expect.poll(() => mocks.deleteBookmark.mock.calls.length).toBe(1);
		expect((await row())?.deletedAt).toBeGreaterThan(0);
	});
});
