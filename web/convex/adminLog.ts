import { type Infer, v } from "convex/values";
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

export const logInternal = internalMutation({
	args: { action, externalId: v.optional(v.string()) },
	handler: async (ctx, args) => {
		await logAdminAction(ctx, args.action, args.externalId);
	},
});
