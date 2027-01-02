import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { r2 } from "../../convex/r2";
import schema from "../../convex/schema";

// Account deletion (privacy-page promise). The property that matters here:
// EVERY row of the target user goes, and NOTHING of anyone else's does. How
// access ends and the auth records go is in adminPanel.convex.test.ts.

const modules = import.meta.glob("../../convex/**/*.{js,ts}");

async function seedUser(
	t: ReturnType<typeof convexTest>,
	tag: string,
): Promise<{ userId: Id<"users">; bookId: Id<"books"> }> {
	return t.run(async (ctx) => {
		const userId = await ctx.db.insert("users", {
			authProvider: "better-auth",
			externalId: `auth-${tag}`,
			email: `${tag}@test.local`,
			createdAt: 1,
		});
		const bookId = await ctx.db.insert("books", {
			ownerId: userId,
			title: `Book of ${tag}`,
			epubKey: `books/placeholder-${tag}/book.epub`,
			fileSize: 1024,
			createdAt: 1,
			updatedAt: 1,
		});
		await ctx.db.insert("userBooks", {
			userId,
			bookId,
			lastSectionIndex: 0,
			updatedAt: 1,
		});
		await ctx.db.insert("progressHistory", {
			userId,
			bookId,
			sectionIndex: 0,
			progressServerTime: 1,
			recordedAt: 1,
			cause: "reading",
		});
		await ctx.db.insert("bookmarks", {
			userId,
			bookId,
			sectionIndex: 0,
			blockIndex: 0,
			offset: 0,
			createdAt: 1,
		});
		await ctx.db.insert("highlights", {
			userId,
			clientKey: `highlight-${tag}`,
			bookId,
			sectionIndex: 0,
			fromBlock: 0,
			fromOffset: 0,
			toBlock: 0,
			toOffset: 1,
			text: "a",
			color: "amber",
			createdAt: 1,
			updatedAt: 1,
		});
		await ctx.db.insert("textRules", {
			userId,
			clientKey: `rule-${tag}`,
			bookId,
			find: "a",
			replace: "b",
			isLine: false,
			createdAt: 1,
			updatedAt: 1,
		});
		const collectionId = await ctx.db.insert("collections", {
			userId,
			name: `Shelf of ${tag}`,
			clientKey: `ck-${tag}`,
			createdAt: 1,
			updatedAt: 1,
		});
		await ctx.db.insert("collectionBooks", {
			userId,
			collectionId,
			bookId,
			clientKey: `ckb-${tag}`,
			createdAt: 1,
			updatedAt: 1,
		});
		await ctx.db.insert("userSettings", {
			userId,
			fontScale: 1,
			lineHeight: 1.6,
			contentWidth: 680,
			theme: "paper",
			updatedAt: 1,
		});
		return { userId, bookId };
	});
}

const rowsFor = (t: ReturnType<typeof convexTest>, userId: Id<"users">) =>
	t.run(async (ctx) => {
		const owned = <T extends { userId?: Id<"users">; ownerId?: Id<"users"> }>(
			rows: T[],
		) => rows.filter((r) => r.userId === userId || r.ownerId === userId);
		return {
			user: await ctx.db.get(userId),
			books: owned(await ctx.db.query("books").collect()).length,
			userBooks: owned(await ctx.db.query("userBooks").collect()).length,
			progressHistory: owned(await ctx.db.query("progressHistory").collect())
				.length,
			bookmarks: owned(await ctx.db.query("bookmarks").collect()).length,
			collections: owned(await ctx.db.query("collections").collect()).length,
			collectionBooks: owned(await ctx.db.query("collectionBooks").collect())
				.length,
			userSettings: owned(await ctx.db.query("userSettings").collect()).length,
		};
	});

describe("account deletion", () => {
	test("deletes every row of the target user and nothing of anyone else's", async () => {
		vi.useFakeTimers();
		const deleteObject = vi
			.spyOn(r2, "deleteObject")
			.mockResolvedValue(undefined);
		const t = convexTest(schema, modules);
		const a = await seedUser(t, "alice");
		const b = await seedUser(t, "bob");

		await t.mutation(internal.admin.eraseLibraryInternal, {
			externalId: "auth-alice",
		});
		await t.finishAllScheduledFunctions(vi.runAllTimers);
		vi.useRealTimers();
		expect(deleteObject.mock.calls.map(([, key]) => key)).toEqual([
			`books/${a.bookId}/book.epub`,
			`books/${a.bookId}/cover`,
			// The one that its row names, as of a newer file.
			"books/placeholder-alice/book.epub",
		]);

		expect(await rowsFor(t, a.userId)).toEqual({
			user: null,
			books: 0,
			userBooks: 0,
			progressHistory: 0,
			bookmarks: 0,
			collections: 0,
			collectionBooks: 0,
			userSettings: 0,
		});
		expect(await rowsFor(t, b.userId)).toMatchObject({
			user: { email: "bob@test.local" },
			books: 1,
			userBooks: 1,
			progressHistory: 1,
			bookmarks: 1,
			collections: 1,
			collectionBooks: 1,
			userSettings: 1,
		});
	});
});

describe("admin.resetAllData", () => {
	test("requires explicit confirmation and clears app rows through the internal API", async () => {
		const t = convexTest(schema, modules);
		const user = await seedUser(t, "reset-target");

		await expect(
			t.mutation(internal.admin.resetAllData, { confirm: "not-reset" }),
		).rejects.toThrow("Confirmation required");
		expect((await rowsFor(t, user.userId)).books).toBe(1);

		await expect(
			t.mutation(internal.admin.resetAllData, { confirm: "RESET" }),
		).resolves.toEqual({ ok: true });
		expect(await rowsFor(t, user.userId)).toEqual({
			user: null,
			books: 0,
			userBooks: 0,
			progressHistory: 0,
			bookmarks: 0,
			collections: 0,
			collectionBooks: 0,
			userSettings: 0,
		});
	});
});
