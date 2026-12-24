import { type EmailId, Resend } from "@convex-dev/resend";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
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
		await ctx.db.insert("accountEmails", { ...args, createdAt: Date.now() });
	},
});

export const accountEmails = (ctx: QueryCtx, externalId: string) =>
	ctx.db
		.query("accountEmails")
		.withIndex("by_external_id", (q) => q.eq("externalId", externalId))
		.order("desc");

/** A sent email and what became of it. */
export const describeEmail = async (
	ctx: QueryCtx,
	email: Doc<"accountEmails">,
) => {
	const status = await resend.status(ctx, email.emailId as EmailId);
	const outcome: "sent" | "delivered" | "bounced" | "failed" | "spam" =
		status?.bounced || status?.status === "bounced"
			? "bounced"
			: status?.failed || status?.status === "failed"
				? "failed"
				: status?.complained
					? "spam"
					: status?.status === "delivered"
						? "delivered"
						: "sent";
	return {
		id: email._id,
		externalId: email.externalId,
		kind: email.kind,
		sentAt: email.createdAt,
		outcome,
		isProblem:
			outcome === "bounced" || outcome === "failed" || outcome === "spam",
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
