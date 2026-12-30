import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "vitest-browser-react";
import { useProgressSync } from "../hooks/useProgressSync";
import { activateUserDatabase, db, forgetActiveUserDatabase } from "../lib/db";
import { getSyncDeviceInfo } from "../lib/syncDevice";

const mocks = vi.hoisted(() => ({
	updateProgress: vi.fn(),
	remote: null as object | null | undefined,
}));

vi.mock("convex/react", () => ({
	useQuery: (_query: unknown, args: unknown) =>
		args === "skip" ? undefined : mocks.remote,
	useMutation: () => mocks.updateProgress,
}));

beforeEach(async () => {
	await db.progress.clear();
	mocks.updateProgress.mockReset();
	mocks.remote = null;
	Object.defineProperty(window.navigator, "onLine", {
		configurable: true,
		value: true,
	});
});

describe("useProgressSync before the server has answered", () => {
	const row = {
		sectionIndex: 1,
		blockIndex: 4,
		blockOffset: 0,
		editedAt: 1,
		dirty: 0 as const,
		syncedServerTime: 5,
	};
	const started = (canQuery: boolean) =>
		renderHook(
			(props?: { canQuery: boolean }) =>
				useProgressSync({
					bookId: "book_early",
					canQuery: props?.canQuery ?? canQuery,
				}),
			{ initialProps: { canQuery } },
		);

	it("keeps a place that is shown until there is a newer one", async () => {
		await db.progress.put({ bookId: "book_early", ...row });
		mocks.remote = undefined;
		const { result, rerender } = await started(false);
		await expect
			.poll(() => result.current.effectiveProgress?.blockIndex)
			.toBe(4);
		expect(result.current.hasAnswer).toBe(false);

		await rerender({ canQuery: true });
		expect(result.current.effectiveProgress?.blockIndex).toBe(4);
		expect(result.current.hasAnswer).toBe(false);

		mocks.remote = {
			lastSectionIndex: 1,
			lastBlockIndex: 9,
			progressUpdatedAt: 8,
		};
		await rerender({ canQuery: true });
		expect(result.current.effectiveProgress).toMatchObject({
			blockIndex: 9,
			source: "remote",
		});
		expect(result.current.hasAnswer).toBe(true);
	});

	// Another device is at block 9 when the server answers.
	const answeredAfter = async (
		before: Partial<typeof row> | null,
		remote: object,
	) => {
		if (before) {
			await db.progress.put({ bookId: "book_early", ...row, ...before });
		}
		mocks.updateProgress.mockResolvedValue({ accepted: true, serverTime: 20 });
		mocks.remote = undefined;
		const { result, rerender } = await started(false);
		await expect
			.poll(() => result.current.effectiveProgress?.blockIndex)
			.toBe(4);
		return async (read: number | null) => {
			if (read !== null) {
				await result.current.saveProgress({
					sectionIndex: 1,
					blockIndex: read,
					blockOffset: 0,
				});
				// Kept at once, or it would be lost with the page.
				expect(await db.progress.get("book_early")).toMatchObject({
					blockIndex: read,
					dirty: 1,
				});
				await expect
					.poll(() => result.current.effectiveProgress?.blockIndex)
					.toBe(read);
			}
			await rerender({ canQuery: true });
			// Not before it is known what the server has.
			expect(mocks.updateProgress).not.toHaveBeenCalled();
			mocks.remote = {
				lastSectionIndex: 1,
				lastBlockIndex: 9,
				progressUpdatedAt: 8,
				...remote,
			};
			await rerender({ canQuery: true });
			return result;
		};
	};

	it("lets a newer place win over what was read meanwhile", async () => {
		const result = await (
			await answeredAfter({}, { progressDeviceId: "other" })
		)(6);
		expect(result.current.effectiveProgress).toMatchObject({
			blockIndex: 9,
			source: "remote",
		});
		await expect
			.poll(() => db.progress.get("book_early"))
			.toMatchObject({ blockIndex: 9, dirty: 0, syncedServerTime: 8 });
		expect(mocks.updateProgress).not.toHaveBeenCalled();
	});

	it("sends what was read meanwhile when nobody else was further", async () => {
		const result = await (
			await answeredAfter({}, { lastBlockIndex: 4, progressUpdatedAt: 5 })
		)(6);
		expect(result.current.effectiveProgress?.blockIndex).toBe(6);
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);
	});

	it("knows its own answer that got lost", async () => {
		const result = await (
			await answeredAfter({}, { progressDeviceId: getSyncDeviceInfo().id })
		)(6);
		expect(result.current.effectiveProgress?.blockIndex).toBe(6);
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);
	});

	it("leaves what was read before this visit to the server", async () => {
		const result = await (
			await answeredAfter({ dirty: 1 as never }, { progressDeviceId: "other" })
		)(null);
		expect(result.current.effectiveProgress?.blockIndex).toBe(4);
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);
	});

	it("does not restore section zero from an import while the first scroll is being saved", async () => {
		mocks.remote = undefined;
		const { result, rerender } = await renderHook(() =>
			useProgressSync({ bookId: "imported", canQuery: true, initial: null }),
		);
		expect(result.current.isAsking).toBe(true);
		// registerImport makes this row even though nobody has read yet.
		mocks.remote = { lastSectionIndex: 0, updatedAt: 50, lastActivityAt: 50 };
		await rerender();
		expect(result.current.hasAnswer).toBe(true);
		expect(result.current.effectiveProgress).toBeNull();
		expect(await db.progress.get("imported")).toBeUndefined();
	});

	it.each([true, false])(
		"opens a downloaded chapter before the live answer (saved place: %s)",
		async (known) => {
			const bookId = "downloaded";
			const initial = known ? { bookId, ...row } : null;
			if (initial) await db.progress.put(initial);
			mocks.remote = undefined;
			const { result, rerender } = await renderHook(() =>
				useProgressSync({ bookId, canQuery: true, initial }),
			);
			expect(result.current.effectiveProgress?.blockIndex ?? null).toBe(
				known ? 4 : null,
			);
			expect(result.current.effectiveProgress).not.toBeUndefined();
			expect(result.current.isAsking).toBe(true);
			expect(mocks.updateProgress).not.toHaveBeenCalled();
			mocks.remote = {
				lastSectionIndex: 1,
				lastBlockIndex: 9,
				progressUpdatedAt: 8,
			};
			await rerender();
			expect(result.current.effectiveProgress).toMatchObject({
				blockIndex: 9,
				source: "remote",
			});
		},
	);

	it.each([
		["with a place", true],
		["without one", false],
	])(
		"waits for it when signed in from the start, %s",
		async (_name, isKnown) => {
			if (isKnown) {
				await db.progress.put({ bookId: "book_early", ...row });
			}
			mocks.remote = undefined;
			const { result } = await started(true);
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(result.current.effectiveProgress).toBeUndefined();
		},
	);

	it("does not take a book without a place here for one at its start", async () => {
		mocks.remote = undefined;
		const { result, rerender } = await started(false);
		await expect.poll(() => result.current.effectiveProgress).toBeNull();
		await rerender({ canQuery: true });
		expect(result.current.effectiveProgress).toBeUndefined();
	});
});

describe("useProgressSync in-flight edits", () => {
	it("does not dirty or push an identical position again", async () => {
		mocks.updateProgress.mockResolvedValue({
			accepted: true,
			serverTime: 10,
		});
		const { result } = await renderHook(() =>
			useProgressSync({ bookId: "book_idempotent", canQuery: true }),
		);
		const position = {
			sectionIndex: 3,
			blockIndex: 2,
			blockOffset: 0.5,
			sectionFraction: 0.4,
		};
		await result.current.saveProgress(position);
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);
		await expect
			.poll(async () => (await db.progress.get("book_idempotent"))?.dirty)
			.toBe(0);

		await result.current.saveProgress(position);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(mocks.updateProgress).toHaveBeenCalledTimes(1);
		expect((await db.progress.get("book_idempotent"))?.dirty).toBe(0);
	});

	it("sends how much of the text was read, and takes the winner's", async () => {
		mocks.updateProgress.mockResolvedValue({
			accepted: false,
			serverTime: 10,
			lastSectionIndex: 5,
			lastBookFraction: 0.7,
		});
		const { result } = await renderHook(() =>
			useProgressSync({ bookId: "book_share", canQuery: true }),
		);
		await result.current.saveProgress({
			sectionIndex: 3,
			blockIndex: 2,
			blockOffset: 0.5,
			sectionFraction: 0.4,
			bookFraction: 0.3,
		});
		await expect
			.poll(async () => (await db.progress.get("book_share"))?.dirty)
			.toBe(0);
		expect(mocks.updateProgress.mock.calls[0][0].lastBookFraction).toBe(0.3);
		expect(await db.progress.get("book_share")).toMatchObject({
			sectionIndex: 5,
			bookFraction: 0.7,
		});
	});

	it("rebases and flushes a newer position saved during an accepted push", async () => {
		let resolveFirst: (value: {
			accepted: boolean;
			serverTime: number;
		}) => void = () => {};
		mocks.updateProgress
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve;
					}),
			)
			.mockResolvedValueOnce({ accepted: true, serverTime: 102 });

		const { result } = await renderHook(() =>
			useProgressSync({ bookId: "book_a", canQuery: true }),
		);

		await result.current.saveProgress({
			sectionIndex: 1,
			blockIndex: 2,
			blockOffset: 0.25,
		});
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);

		// This edit lands while section 1 is still awaiting its response.
		await result.current.saveProgress({
			sectionIndex: 15,
			blockIndex: 7,
			blockOffset: 0.5,
		});
		resolveFirst({ accepted: true, serverTime: 101 });

		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(2);
		expect(mocks.updateProgress.mock.calls[1]?.[0]).toEqual(
			expect.objectContaining({
				lastSectionIndex: 15,
				baseServerTime: 101,
			}),
		);
		await expect
			.poll(async () => (await db.progress.get("book_a"))?.dirty)
			.toBe(0);
		expect((await db.progress.get("book_a"))?.syncedServerTime).toBe(102);
	});

	it("rebases a newer position after the first in-flight write is rejected", async () => {
		let resolveFirst: (value: {
			accepted: boolean;
			serverTime: number;
		}) => void = () => {};
		mocks.updateProgress
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolveFirst = resolve;
					}),
			)
			.mockResolvedValueOnce({ accepted: true, serverTime: 102 });

		const { result } = await renderHook(() =>
			useProgressSync({ bookId: "book_rejected", canQuery: true }),
		);
		await result.current.saveProgress({
			sectionIndex: 1,
			blockIndex: 0,
			blockOffset: 0,
		});
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);
		await result.current.saveProgress({
			sectionIndex: 15,
			blockIndex: 0,
			blockOffset: 0,
		});
		resolveFirst({ accepted: false, serverTime: 101 });

		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(2);
		expect(mocks.updateProgress.mock.calls[1]?.[0]).toEqual(
			expect.objectContaining({
				lastSectionIndex: 15,
				baseServerTime: 101,
			}),
		);
		await expect
			.poll(async () => (await db.progress.get("book_rejected"))?.dirty)
			.toBe(0);
	});

	it("durably adopts the winning server position in the rejection acknowledgement", async () => {
		mocks.updateProgress.mockResolvedValueOnce({
			accepted: false,
			serverTime: 50,
			lastSectionIndex: 15,
			lastBlockIndex: 4,
			lastBlockOffset: 0.5,
			lastSectionFraction: 0.75,
		});
		const { result } = await renderHook(() =>
			useProgressSync({ bookId: "book_rejected_value", canQuery: true }),
		);
		await result.current.saveProgress({
			sectionIndex: 0,
			blockIndex: 0,
			blockOffset: 0,
		});

		await expect
			.poll(async () => (await db.progress.get("book_rejected_value"))?.dirty)
			.toBe(0);
		expect(await db.progress.get("book_rejected_value")).toEqual(
			expect.objectContaining({
				sectionIndex: 15,
				blockIndex: 4,
				blockOffset: 0.5,
				sectionFraction: 0.75,
				syncedServerTime: 50,
			}),
		);
	});

	it("retries a durable dirty position when the browser comes back online", async () => {
		Object.defineProperty(window.navigator, "onLine", {
			configurable: true,
			value: false,
		});
		mocks.updateProgress
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({ accepted: true, serverTime: 5 });
		const { result } = await renderHook(() =>
			useProgressSync({ bookId: "book_retry", canQuery: true }),
		);
		await result.current.saveProgress({
			sectionIndex: 4,
			blockIndex: 1,
			blockOffset: 0,
		});
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);
		expect((await db.progress.get("book_retry"))?.dirty).toBe(1);

		Object.defineProperty(window.navigator, "onLine", {
			configurable: true,
			value: true,
		});
		window.dispatchEvent(new Event("online"));

		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(2);
		await expect
			.poll(async () => (await db.progress.get("book_retry"))?.dirty)
			.toBe(0);
	});

	it("cannot acknowledge an old account's in-flight write in the next account", async () => {
		let resolveWrite: (value: {
			accepted: boolean;
			serverTime: number;
		}) => void = () => {};
		mocks.updateProgress.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveWrite = resolve;
				}),
		);

		activateUserDatabase("sync-account-a");
		const { result, unmount } = await renderHook(() =>
			useProgressSync({ bookId: "shared_book_id", canQuery: true }),
		);
		await result.current.saveProgress({
			sectionIndex: 15,
			blockIndex: 1,
			blockOffset: 0,
		});
		await expect.poll(() => mocks.updateProgress.mock.calls.length).toBe(1);

		// Account A's subtree unmounts before the database binding switches to B.
		// Its delayed response must retain A's captured handle, never the live
		// exported binding that now points at B.
		unmount();
		activateUserDatabase("sync-account-b");
		await db.progress.put({
			bookId: "shared_book_id",
			sectionIndex: 2,
			blockIndex: 0,
			blockOffset: 0,
			editedAt: 1,
			dirty: 1,
			syncedServerTime: 0,
		});

		resolveWrite({ accepted: true, serverTime: 99 });
		await new Promise((resolve) => setTimeout(resolve, 50));
		const accountBRow = await db.progress.get("shared_book_id");
		expect(accountBRow).toEqual(
			expect.objectContaining({
				sectionIndex: 2,
				dirty: 1,
				syncedServerTime: 0,
			}),
		);

		forgetActiveUserDatabase();
	});
});
