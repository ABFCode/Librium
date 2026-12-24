import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
	internalAction,
	internalMutation,
	internalQuery,
} from "./_generated/server";

// Reading times are overwritten by the next reading, so how many people read
// on a given day has to be counted when that day ends (crons.ts).

const DAY_MS = 24 * 60 * 60 * 1000;

export const countReadersPage = internalQuery({
	args: { since: v.number(), cursor: v.union(v.string(), v.null()) },
	handler: async (ctx, args) => {
		const { page, isDone, continueCursor } = await ctx.db
			.query("users")
			.paginate({ numItems: 200, cursor: args.cursor });
		const reads = await Promise.all(
			page.map((user) =>
				ctx.db
					.query("userBooks")
					.withIndex("by_user_activity", (q) =>
						q.eq("userId", user._id).gte("lastActivityAt", args.since),
					)
					.first(),
			),
		);
		return {
			count: reads.filter((read) => read !== null).length,
			isDone,
			continueCursor,
		};
	},
});

export const saveDay = internalMutation({
	args: { day: v.number(), activeReaders: v.number() },
	handler: async (ctx, args) => {
		const existing = await ctx.db
			.query("dailyStats")
			.withIndex("by_day", (q) => q.eq("day", args.day))
			.first();
		if (existing) {
			await ctx.db.patch("dailyStats", existing._id, args);
		} else {
			await ctx.db.insert("dailyStats", args);
		}
	},
});

/** Count yesterday's readers. Runs just after midnight UTC. */
export const recordYesterday = internalAction({
	args: {},
	handler: async (ctx): Promise<void> => {
		const day = Math.floor(Date.now() / DAY_MS) * DAY_MS - DAY_MS;
		let activeReaders = 0;
		let cursor: string | null = null;
		for (;;) {
			const page: { count: number; isDone: boolean; continueCursor: string } =
				await ctx.runQuery(internal.adminStats.countReadersPage, {
					since: day,
					cursor,
				});
			activeReaders += page.count;
			if (page.isDone) {
				break;
			}
			cursor = page.continueCursor;
		}
		await ctx.runMutation(internal.adminStats.saveDay, { day, activeReaders });
	},
});
