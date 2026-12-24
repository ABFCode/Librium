import { type EmailId, Resend } from "@convex-dev/resend";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import {
	type ActionCtx,
	internalMutation,
	type QueryCtx,
} from "./_generated/server";

// Outbound transactional email (Resend, via the official Convex component:
// durable queue, exactly-once idempotency). Auth mail only — password
// resets and email verification. Nothing promotional ever sends from this
// domain: that's the deliverability contract that keeps reset links out of
// spam folders.
//
// Env-gated like billing: RESEND_API_KEY unset means sends are skipped with
// a logged warning (local/e2e backends work without an account). EMAIL_FROM
// overrides the sender, which must be on a Resend-verified domain.

export const isEmailConfigured = (): boolean =>
	Boolean(process.env.RESEND_API_KEY);

const from = (): string =>
	process.env.EMAIL_FROM || "Librium <hello@librium.dev>";

export const resend: Resend = new Resend(components.resend, {
	// The component defaults to test mode (delivers only to Resend's test
	// addresses). A configured key means we mean it.
	testMode: false,
});

/** Bounces are only known once Resend reports them (docs/email-setup.md). */
export const hasBounceReports = (): boolean =>
	Boolean(process.env.RESEND_WEBHOOK_SECRET);

type EmailKind = "invite" | "reset" | "verify";

export const recordEmailInternal = internalMutation({
	args: {
		externalId: v.string(),
		kind: v.union(v.literal("invite"), v.literal("reset"), v.literal("verify")),
		emailId: v.string(),
	},
	handler: async (ctx, args) => {
		const row = { ...args, createdAt: Date.now() };
		const last = await findLastEmail(ctx, args.externalId);
		if (last) {
			await ctx.db.replace("accountEmails", last._id, row);
		} else {
			await ctx.db.insert("accountEmails", row);
		}
	},
});

export const findLastEmail = async (ctx: QueryCtx, externalId: string) =>
	await ctx.db
		.query("accountEmails")
		.withIndex("by_external_id", (q) => q.eq("externalId", externalId))
		.first();

/** The last email sent to an account and what became of it. */
export const lastEmailOf = async (ctx: QueryCtx, externalId: string) => {
	const last = await findLastEmail(ctx, externalId);
	if (!last) {
		return null;
	}
	const status = await resend.status(ctx, last.emailId as EmailId);
	const problem: "bounced" | "failed" | "spam" | null = !status
		? null
		: status.bounced || status.status === "bounced"
			? "bounced"
			: status.failed || status.status === "failed"
				? "failed"
				: status.complained
					? "spam"
					: null;
	return {
		kind: last.kind,
		sentAt: last.createdAt,
		isDelivered: status?.status === "delivered",
		problem,
	};
};

/**
 * Queue one auth email, from Better Auth's handlers. Never throws on missing config — an auth
 * flow must not 500 because email isn't set up; the warn is the tripwire.
 */
export const sendAuthEmail = async (
	ctx: ActionCtx,
	options: {
		userId: string;
		kind: EmailKind;
		to: string;
		subject: string;
		html: string;
		text: string;
	},
): Promise<void> => {
	if (!isEmailConfigured()) {
		console.warn(
			`[librium] RESEND_API_KEY unset; skipped "${options.subject}" to ${options.to}`,
		);
		return;
	}
	const emailId = await resend.sendEmail(ctx, {
		from: from(),
		to: options.to,
		subject: options.subject,
		html: options.html,
		text: options.text,
	});
	await ctx.runMutation(internal.email.recordEmailInternal, {
		externalId: options.userId,
		kind: options.kind,
		emailId,
	});
};
