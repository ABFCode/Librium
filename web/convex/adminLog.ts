import { type Infer, v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import schema from "./schema";

const action = schema.tables.adminLog.validator.fields.action;

/** Note something done on the admin page, for its Activity tab. */
export const logAdminAction = async (
	ctx: MutationCtx,
	name: Infer<typeof action>,
	externalId?: string,
): Promise<void> => {
	await ctx.db.insert("adminLog", {
		action: name,
		externalId,
		createdAt: Date.now(),
	});
};

type AuthUserPage = {
	page: { _id: string; createdAt: number }[];
	isDone: boolean;
	continueCursor: string;
};

/** By hand, once: note who signed up before signing up was noted. */
export const backfillJoined = internalMutation({
	args: { cursor: v.optional(v.string()) },
	handler: async (ctx, args): Promise<void> => {
		const users: AuthUserPage = await ctx.runQuery(
			components.betterAuth.adapter.findMany,
			{
				model: "user",
				paginationOpts: { numItems: 100, cursor: args.cursor ?? null },
			},
		);
		for (const user of users.page) {
			const entries = await ctx.db
				.query("adminLog")
				.withIndex("by_external_id", (q) => q.eq("externalId", user._id))
				.collect();
			if (
				!entries.some((e) => e.action === "joined" || e.action === "invited")
			) {
				await ctx.db.insert("adminLog", {
					action: "joined",
					externalId: user._id,
					createdAt: user.createdAt,
				});
			}
		}
		if (!users.isDone) {
			await ctx.scheduler.runAfter(0, internal.adminLog.backfillJoined, {
				cursor: users.continueCursor,
			});
		}
	},
});

export const logInternal = internalMutation({
	args: { action, externalId: v.optional(v.string()) },
	handler: async (ctx, args) => {
		await logAdminAction(ctx, args.action, args.externalId);
	},
});
