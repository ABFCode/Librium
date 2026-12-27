import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.{js,ts}");

const seed = async () => {
	const t = convexTest(schema, modules);
	const bookOf = (name: string) =>
		t.run(async (ctx) => {
			const ownerId = await ctx.db.insert("users", {
				authProvider: "better-auth",
				externalId: name,
				createdAt: 1,
			});
			return await ctx.db.insert("books", {
				ownerId,
				title: name,
				createdAt: 1,
				updatedAt: 1,
			});
		});
	const books = { ann: await bookOf("ann"), ben: await bookOf("ben") };
	const as = (name: "ann" | "ben") => t.withIdentity({ subject: name });
	const save = (
		change: Partial<{
			series: string;
			find: string;
			replace: string;
			isOff: boolean;
			isDeleted: boolean;
			bookId: Id<"books">;
			baseServerTime: number;
			deviceId: string;
			edit: number;
		}> = {},
		name: "ann" | "ben" = "ann",
	) =>
		as(name).mutation(api.textRules.save, {
			clientKey: "k",
			bookId: books[name],
			find: "Lin",
			replace: "Ryn",
			isLine: false,
			createdAt: 1,
			baseServerTime: 0,
			deviceId: "phone",
			edit: 1,
			...change,
		});
	const list = (name: "ann" | "ben" = "ann") =>
		as(name).query(api.textRules.listByUser, {});
	return { as, books, save, list };
};

test("a correction is saved once and belongs to one person", async () => {
	const { books, save, list } = await seed();
	const first = await save();
	// The answer was lost, and it is sent again.
	expect(await save()).toEqual(first);
	expect(await list()).toMatchObject([{ find: "Lin", replace: "Ryn" }]);
	expect(await list("ben")).toEqual([]);
	// The same key of another person is another correction, for an own book only.
	expect(await save({ bookId: books.ann }, "ben")).toBeNull();
	await save({ replace: "Ben's" }, "ben");
	expect(await list()).toMatchObject([{ replace: "Ryn" }]);
});

test("the first of two devices counts, unless the other has seen it", async () => {
	const { save } = await seed();
	const made = await save();
	const changed = await save({
		replace: "Rin",
		baseServerTime: made?.serverTime,
		edit: 2,
	});
	expect(
		await save({ replace: "Old", baseServerTime: 0, deviceId: "pc" }),
	).toMatchObject({ accepted: false, replace: "Rin" });
	expect(
		await save({
			replace: "New",
			isOff: true,
			baseServerTime: changed?.serverTime,
			deviceId: "pc",
		}),
	).toMatchObject({ accepted: true, replace: "New", isOff: true });
});

test("a deleted one stays deleted, and its words go", async () => {
	const { save, list } = await seed();
	await save();
	// Also by a device that has not seen the last change.
	expect(await save({ isDeleted: true, deviceId: "pc" })).toMatchObject({
		accepted: true,
		deletedAt: expect.any(Number),
	});
	expect(await save({ replace: "Late", edit: 9 })).toMatchObject({
		accepted: false,
		deletedAt: expect.any(Number),
	});
	expect(await list()).toMatchObject([{ find: "", replace: "" }]);
});

test("those of a book go with it, and those of a series stay", async () => {
	const { as, books, save, list } = await seed();
	await save();
	await as("ann").mutation(api.textRules.save, {
		clientKey: "series",
		bookId: books.ann,
		series: "Saga",
		find: "Lin",
		replace: "Ryn",
		isLine: false,
		createdAt: 1,
		baseServerTime: 0,
		deviceId: "phone",
		edit: 1,
	});
	await as("ann").mutation(internal.books.deleteBookData, {
		bookId: books.ann,
	});
	expect((await list()).map(({ clientKey }) => clientKey)).toEqual(["series"]);
	// It can still be changed, but a new one needs a book.
	expect(await save({ replace: "x" })).toBeNull();
});

test("one for a series can move to another book of it, and outlive its first", async () => {
	const { as, books, save, list } = await seed();
	const made = await save({ series: "Saga" });
	const moved = { baseServerTime: made?.serverTime, edit: 2 };
	// Not to a book of someone else.
	expect(await save({ ...moved, bookId: books.ben })).toMatchObject({
		accepted: false,
		bookId: books.ann,
	});
	await as("ann").mutation(internal.books.deleteBookData, {
		bookId: books.ann,
	});
	expect(await list()).toHaveLength(1);
	expect(
		await as("ann").mutation(api.textRules.save, {
			clientKey: "late",
			bookId: books.ann,
			series: "Saga",
			find: "a",
			replace: "b",
			isLine: false,
			createdAt: 1,
			baseServerTime: 0,
			deviceId: "phone",
			edit: 1,
		}),
	).toMatchObject({ accepted: true });
});

test("nothing empty or endless is saved", async () => {
	const { save } = await seed();
	await expect(save({ find: " " })).rejects.toThrow("Invalid correction");
	await expect(save({ replace: "x".repeat(501) })).rejects.toThrow(
		"Invalid correction",
	);
});
