import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Note that a daily job got to its end. One that fails never gets here. */
export const finishJob = async (
	ctx: MutationCtx,
	name: Doc<"jobRuns">["name"],
	note: string,
): Promise<void> => {
	const run = { name, note, finishedAt: Date.now() };
	const last = await ctx.db
		.query("jobRuns")
		.withIndex("by_name", (q) => q.eq("name", name))
		.first();
	if (last) {
		await ctx.db.replace("jobRuns", last._id, run);
	} else {
		await ctx.db.insert("jobRuns", run);
	}
};

/** The end of the daily file sweep: what is left, and what it removed. */
export const finishFileSweep = internalMutation({
	args: {
		bytes: v.number(),
		coverBytes: v.number(),
		files: v.number(),
		removed: v.number(),
	},
	handler: async (ctx, { removed, ...measured }) => {
		const day = Math.floor(Date.now() / DAY_MS) * DAY_MS;
		const today = await ctx.db
			.query("storageDays")
			.withIndex("by_day", (q) => q.eq("day", day))
			.first();
		if (today) {
			await ctx.db.patch("storageDays", today._id, measured);
		} else {
			await ctx.db.insert("storageDays", { day, ...measured });
		}
		await finishJob(
			ctx,
			"files",
			removed === 0
				? "No leftover files"
				: `Removed ${removed} leftover ${removed === 1 ? "file" : "files"}`,
		);
	},
});

/**
 * Count a reader towards today (UTC), once a day, for the admin page's chart.
 * Call before saving their progress: whether they already count is read off
 * their last progress, so no record of who read when is ever kept.
 */
export const countReader = async (
	ctx: MutationCtx,
	userId: Id<"users">,
): Promise<void> => {
	const day = Math.floor(Date.now() / DAY_MS) * DAY_MS;
	const last = await ctx.db
		.query("userBooks")
		.withIndex("by_user_progress", (q) => q.eq("userId", userId))
		.order("desc")
		.first();
	if ((last?.progressUpdatedAt ?? 0) >= day) {
		return;
	}
	const today = await ctx.db
		.query("dailyStats")
		.withIndex("by_day", (q) => q.eq("day", day))
		.first();
	if (today) {
		await ctx.db.patch("dailyStats", today._id, {
			activeReaders: today.activeReaders + 1,
		});
	} else {
		await ctx.db.insert("dailyStats", { day, activeReaders: 1 });
	}
};
