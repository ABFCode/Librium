import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db, saveImportedBook } from "../lib/db";
import { nameOf } from "../lib/olderBook";
import { upload } from "../lib/transfer";
import {
	applyUpdate,
	SAME_BOOK,
	shareIn,
	updateErrorMessage,
} from "../lib/updateBook";

vi.mock("../lib/transfer", { spy: true });

describe("two files of one book", () => {
	it.each([
		["The Long Road", "the long road"],
		["The Long Road c1-320", "The Long Road (c1-c350)"],
		["The Long Road Chapters 1 - 300", "The Long Road: Chapters 1 to 320"],
		["The Long Road [Ch. 1\u2013300]", "The Long Road"],
		["The Long Road (Ongoing)", "The Long Road (Completed)"],
		["Cafe\u0301 Nights", "Caf\u00e9 Nights"],
	])("have one name: %s, %s", (one, other) => {
		expect(nameOf(one)).toBe(nameOf(other));
		expect(nameOf(one)).not.toBe("");
	});

	it.each([
		["The Long Road 1", "The Long Road 2"],
		["The Long Road, Volume 3", "The Long Road, Volume 4"],
		["The Long Road", "The Long Road Home"],
		["1984", "2001"],
	])("are not: %s, %s", (one, other) => {
		expect(nameOf(one)).not.toBe(nameOf(other));
	});

	it("can have a name without any letters that we know", () => {
		expect(nameOf("\u4e94\u884c\u5929")).not.toBe("");
		expect(nameOf("\u2605\u2605\u2605")).toBe("");
	});
});

describe("how much of a book is in a file", () => {
	const DAYS = ["Monday", "Tuesday", "Friday", "Saturday", "Sunday"];
	const sections = (chapters: number[], says = "people sang") =>
		chapters.map((n, orderIndex) => ({
			orderIndex,
			title: `Chapter ${n}`,
			depth: 0,
			blocks: Array.from({ length: 6 }, (_, i) => ({
				kind: "paragraph",
				inlines: [
					{
						kind: "text",
						text: `In chapter ${n} this is line ${i}: ${n * 37 + i * 11} ${says} on ${DAYS[(n * 3 + i) % 5]}.`,
					},
				],
			})),
		}));
	const range = (from: number, to: number) =>
		Array.from({ length: to - from + 1 }, (_, i) => from + i);

	it("is all of it when chapters were added", () => {
		expect(shareIn(sections(range(5, 40)), sections(range(1, 60)))).toBe(1);
	});
	it("is enough when a part was written again", () => {
		const next = [
			...sections(range(1, 15), "riders slept under the old bridge"),
			...sections(range(16, 40)),
		].map((section, orderIndex) => ({ ...section, orderIndex }));
		const share = shareIn(sections(range(1, 40)), next);
		expect(share).toBeGreaterThan(SAME_BOOK);
		expect(share).toBeLessThan(0.8);
	});
	it("is hardly anything in another book", () => {
		const other = sections(range(1, 40), "ships left the harbour at dawn");
		expect(shareIn(sections(range(1, 40)), other)).toBeLessThan(0.1);
	});
	it("can't be told of one without text", () => {
		expect(shareIn([], sections([1]))).toBe(1);
	});
});

describe("why a book wasn't updated", () => {
	const GENERAL = "The book couldn't be updated. Try again in a moment.";
	it("says what someone can do about", () => {
		expect(
			updateErrorMessage(
				new ConvexError({ code: "update_refused", message: "It changed." }),
			),
		).toBe("It changed.");
		expect(
			updateErrorMessage(
				new ConvexError({
					code: "quota_exceeded",
					usedBytes: 90,
					limitBytes: 100,
				}),
				20,
			),
		).not.toBe(GENERAL);
		expect(updateErrorMessage(new Error("This file is damaged."))).toBe(
			"This file is damaged.",
		);
	});
	it("keeps the rest to itself", () => {
		for (const error of [
			new Error("[CONVEX A(bookUpdates:finishUpdate)] Server Error"),
			new ConvexError("TypeError: x is undefined"),
			"?",
		]) {
			expect(updateErrorMessage(error)).toBe(GENERAL);
		}
	});
});

describe("when a book gets a newer file", () => {
	afterEach(() => db.delete().then(() => db.open()));
	const sections = (chapters: number[]) =>
		chapters.map((n, orderIndex) => ({
			orderIndex,
			title: `Chapter ${n}`,
			depth: 0,
			blocks: [
				{
					kind: "paragraph",
					inlines: [{ kind: "text", text: `All of chapter ${n}` }],
				},
			],
		}));
	const book = (chapters: number[], edition?: string) => ({
		bookId: "b1",
		title: "The Long Road",
		edition,
		sections: sections(chapters),
		images: [],
	});

	it("places that came without words during the upload get them, too", async () => {
		await saveImportedBook(book([1, 2, 3]));
		const calls: [string, Record<string, unknown>][] = [];
		const current = {
			lastSectionIndex: 1,
			lastBlockIndex: 0,
			progressUpdatedAt: 7,
		};
		const nothing = { current: null, history: [], bookmarks: [] };
		const call = async (name: never, args: Record<string, unknown>) => {
			const called = getFunctionName(name);
			calls.push([called, args]);
			return (
				{
					"books:getBook": { contentHash: "old" },
					// Read on another device, while the file went up.
					"userBooks:getUserBook": current,
					"userBooks:listProgressHistory": { history: [] },
					"bookmarks:listByUserBook": [],
					"bookUpdates:startUpdate": { url: "https://example.test/file" },
				}[called] ?? null
			);
		};
		vi.mocked(upload).mockResolvedValueOnce(undefined as never);
		await applyUpdate(
			{
				convex: { query: call, mutation: call, action: call } as never,
				database: db,
				bookId: "b1",
			},
			{
				contentHash: "new",
				blob: new Blob(["x"]),
				input: book([0, 1, 2, 3], "new"),
				server: nothing,
				fileName: "new.epub",
			} as never,
		);
		const names = calls.map(([name]) => name);
		const described = names.indexOf("userBooks:describePlaces");
		expect(described).toBeGreaterThan(
			names.indexOf("bookUpdates:finishUpdate"),
		);
		expect(calls[described][1]).toMatchObject({
			current: { serverTime: 7, mark: { text: "All of chapter 2" } },
		});
		expect((await db.books.get("b1"))?.edition).toBe("new");
	});
});
