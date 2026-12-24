import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

const DAY_MS = 24 * 60 * 60 * 1000;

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
