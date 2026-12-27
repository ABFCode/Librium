import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../../convex/_generated/api";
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
	const made = {
		clientKey: "k",
		bookId: books.ann,
		sectionIndex: 1,
		fromBlock: 2,
		fromOffset: 3,
		toBlock: 2,
		toOffset: 9,
		text: "marked",
		color: "amber" as const,
		note: "Why?" as string | undefined,
		createdAt: 1,
		baseServerTime: 0,
		deviceId: "phone",
		edit: 1,
	};
	const save = (
		change: Partial<Omit<typeof made, "color">> & {
			color?: "amber" | "rose";
			isDeleted?: boolean;
			changesNote?: boolean;
		} = {},
		name: "ann" | "ben" = "ann",
	) => as(name).mutation(api.highlights.save, { ...made, ...change });
	const list = (name: "ann" | "ben" = "ann") =>
		as(name).query(api.highlights.listByBook, { bookId: books.ann });
	return { as, books, save, list };
};

test("a highlight is saved once, for the owner of the book", async () => {
	const { save, list } = await seed();
	const first = await save();
	expect(await save()).toEqual(first);
	expect(await list()).toMatchObject([{ text: "marked", note: "Why?" }]);
	expect(await save({}, "ben")).toBeNull();
	expect(await list("ben")).toEqual([]);
});

test("its color and note change, and its words don't", async () => {
	const { save, list } = await seed();
	const first = await save();
	await save({
		color: "rose",
		note: undefined,
		text: "other",
		baseServerTime: first?.serverTime,
		edit: 2,
	});
	const [row] = await list();
	expect(row).toMatchObject({ color: "rose", text: "marked" });
	expect(row.note).toBeUndefined();
	// One that never saw this change is told how it is now.
	expect(await save({ note: "Late", deviceId: "pc" })).toMatchObject({
		accepted: false,
		color: "rose",
	});
});

test("a note is never lost to a change on another device", async () => {
	const { save, list } = await seed();
	const first = await save({ note: undefined });
	const base = first?.serverTime;
	// The PC changes the color. The phone, which didn't hear of it, wrote a note.
	await save({
		note: undefined,
		color: "rose",
		baseServerTime: base,
		deviceId: "pc",
	});
	const own = { note: "Written offline", baseServerTime: base, edit: 2 };
	expect(await save({ ...own, changesNote: true })).toMatchObject({
		accepted: false,
		color: "rose",
		note: "Written offline",
	});
	// Its answer is lost, and it comes again.
	await save({ ...own, changesNote: true });
	expect((await list())[0].note).toBe("Written offline");
	// Both wrote: both stay.
	await save({
		note: "By the PC",
		changesNote: true,
		baseServerTime: base,
		deviceId: "pc",
		edit: 9,
	});
	expect((await list())[0].note).toBe("Written offline\n\nBy the PC");
});

test("a removed one stays removed, and its words go", async () => {
	const { as, books, save, list } = await seed();
	await save();
	await save({ isDeleted: true, deviceId: "pc" });
	expect(await save({ edit: 9 })).toMatchObject({
		accepted: false,
		deletedAt: expect.any(Number),
	});
	const [row] = await list();
	expect(row.text).toBe("");
	expect(row.note).toBeUndefined();
	await as("ann").mutation(internal.books.deleteBookData, {
		bookId: books.ann,
	});
	expect(await list()).toEqual([]);
	expect(await save({ clientKey: "late" })).toBeNull();
});

test("nothing endless is saved", async () => {
	const { save } = await seed();
	await expect(save({ text: "x".repeat(6001) })).rejects.toThrow("Invalid");
	await expect(save({ note: "x".repeat(10_001) })).rejects.toThrow("Invalid");
});
