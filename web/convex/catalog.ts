import { v } from "convex/values";
import { edition, fetchEdition } from "../catalog/download";
import { api } from "./_generated/api";
import { action, mutation } from "./_generated/server";
import { requireViewerUserId } from "./authHelpers";

// Called directly by Pages, or from the action in local and non-Pages builds.
export const authorize = mutation({
	args: { id: v.number() },
	handler: async (
		ctx,
		{ id },
	): Promise<number | "busy" | "limit" | "unavailable"> => {
		const userId = await requireViewerUserId(ctx);
		const format = edition(id);
		if (!format) return "unavailable";
		const usage = await ctx.db
			.query("catalogDownloads")
			.withIndex("by_user", (q) => q.eq("userId", userId))
			.unique();
		const now = Date.now();
		const day = Math.floor(now / 86_400_000);
		const count = usage?.day === day ? usage.count : 0;
		if (count >= 100) return "limit";
		if (usage && now - usage.last < 3000) return "busy";
		const updated = { day, count: count + 1, last: now };
		if (usage) await ctx.db.patch("catalogDownloads", usage._id, updated);
		else await ctx.db.insert("catalogDownloads", { userId, ...updated });
		return format;
	},
});
export const download = action({
	args: { id: v.number() },
	handler: async (
		ctx,
		{ id },
	): Promise<ArrayBuffer | "limit" | "busy" | "unavailable"> => {
		const format = await ctx.runMutation(api.catalog.authorize, { id });
		return typeof format === "number" ? fetchEdition(id, format) : format;
	},
});
