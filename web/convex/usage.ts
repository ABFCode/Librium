import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
	internalAction,
	internalMutation,
	type MutationCtx,
	type QueryCtx,
} from "./_generated/server";

// Running totals per account for the admin page, which would otherwise read
// every book of everyone to add them up. Every change to a book that affects
// them goes through changeUsage. The storage limit does not rely on them: it
// counts the books themselves (quota.ts).

const DAY_MS = 24 * 60 * 60 * 1000;
export const RECENT_DAYS = 92;

type Counted = Pick<Doc<"books">, "createdAt" | "epubKey" | "fileSize">;
export type Usage = Pick<Doc<"accountUsage">, "books" | "bytes" | "addedDays">;

const dayOf = (time: number) => Math.floor(time / DAY_MS) * DAY_MS;

const findUsage = (ctx: QueryCtx, userId: Id<"users">) =>
	ctx.db
		.query("accountUsage")
		.withIndex("by_user", (q) => q.eq("userId", userId))
		.first();

/** The totals with one book added (sign 1) or taken away (sign -1). */
const withBook = (usage: Usage, book: Counted, sign: 1 | -1): Usage => {
	const day = dayOf(book.createdAt);
	const oldest = dayOf(Date.now()) - RECENT_DAYS * DAY_MS;
	const before = usage.addedDays.find((d) => d.day === day)?.count ?? 0;
	return {
		books: usage.books + sign,
		// Same rule as quota.attachedUsageBytes: only backed-up files count.
		bytes: usage.bytes + (book.epubKey ? sign * (book.fileSize ?? 0) : 0),
		addedDays: [
			...usage.addedDays.filter((d) => d.day !== day),
			{ day, count: before + sign },
		]
			.filter((d) => d.count > 0 && d.day >= oldest)
			.sort((a, b) => a.day - b.day),
	};
};

const countBooks = async (
	ctx: QueryCtx,
	userId: Id<"users">,
): Promise<Usage> => {
	const books = await ctx.db
		.query("books")
		.withIndex("by_owner", (q) => q.eq("ownerId", userId))
		.collect();
	return books.reduce<Usage>((usage, book) => withBook(usage, book, 1), {
		books: 0,
		bytes: 0,
		addedDays: [],
	});
};

/** Call right after adding, changing or deleting a book. */
export const changeUsage = async (
	ctx: MutationCtx,
	userId: Id<"users">,
	before: Counted | null,
	after: Counted | null,
): Promise<void> => {
	const row = await findUsage(ctx, userId);
	if (!row) {
		await ctx.db.insert("accountUsage", {
			userId,
			...(await countBooks(ctx, userId)),
		});
		return;
	}
	const without = before ? withBook(row, before, -1) : row;
	const { books, bytes, addedDays } = after
		? withBook(without, after, 1)
		: without;
	await ctx.db.patch("accountUsage", row._id, { books, bytes, addedDays });
};

export const usageOf = async (
	ctx: QueryCtx,
	userId: Id<"users">,
): Promise<Usage> =>
	(await findUsage(ctx, userId)) ?? (await countBooks(ctx, userId));

export const recount = internalMutation({
	args: { userId: v.id("users") },
	handler: async (ctx, { userId }) => {
		const usage = { userId, ...(await countBooks(ctx, userId)) };
		const row = await findUsage(ctx, userId);
		if (row) {
			await ctx.db.replace("accountUsage", row._id, usage);
		} else {
			await ctx.db.insert("accountUsage", usage);
		}
	},
});

export const usersPage = internalMutation({
	args: { cursor: v.union(v.string(), v.null()) },
	handler: async (ctx, args) => {
		const { page, isDone, continueCursor } = await ctx.db
			.query("users")
			.paginate({ numItems: 100, cursor: args.cursor });
		for (const user of page) {
			await ctx.scheduler.runAfter(0, internal.usage.recount, {
				userId: user._id,
			});
		}
		return { isDone, continueCursor };
	},
});

/** By hand, to fill in accounts older than the totals or to repair them. */
export const recountAll = internalAction({
	args: {},
	handler: async (ctx): Promise<void> => {
		let cursor: string | null = null;
		for (let isDone = false; !isDone; ) {
			const result: { isDone: boolean; continueCursor: string } =
				await ctx.runMutation(internal.usage.usersPage, { cursor });
			isDone = result.isDone;
			cursor = result.continueCursor;
		}
	},
});
