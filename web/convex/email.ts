import { type EmailId, Resend } from "@convex-dev/resend";
import { type Infer, type ObjectType, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
	type ActionCtx,
	internalMutation,
	type MutationCtx,
	type QueryCtx,
} from "./_generated/server";
import { finishJob } from "./adminStats";
import { emailKind, type emailOutcome } from "./schema";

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

const emailFields = {
	externalId: v.string(),
	kind: emailKind,
	resetToken: v.optional(v.string()),
	to: v.string(),
	subject: v.string(),
	html: v.string(),
	text: v.string(),
};

/** Sending and the admin page's record of it happen together or not at all. */
export const queueInternal = internalMutation({
	args: emailFields,
	handler: async (ctx, { externalId, kind, resetToken, ...message }) => {
		const emailId = await resend.sendEmail(ctx, { from: from(), ...message });
		await ctx.db.insert("accountEmails", {
			externalId,
			kind,
			resetToken,
			emailId,
			createdAt: Date.now(),
		});
	},
});

export const accountEmails = (ctx: QueryCtx, externalId: string) =>
	ctx.db
		.query("accountEmails")
		.withIndex("by_external_id", (q) => q.eq("externalId", externalId))
		.order("desc");

const outcomeOf = async (
	ctx: QueryCtx,
	email: Doc<"accountEmails">,
): Promise<{ outcome: Infer<typeof emailOutcome>; reason?: string }> => {
	if (email.outcome) {
		return { outcome: email.outcome, reason: email.reason };
	}
	const status = await resend.status(ctx, email.emailId as EmailId);
	if (!status) {
		return { outcome: "unknown" };
	}
	const reason = status.errorMessage ?? undefined;
	if (status.bounced || status.status === "bounced") {
		return { outcome: "bounced", reason };
	}
	if (status.failed || status.status === "failed") {
		return { outcome: "failed", reason };
	}
	if (status.complained) {
		return { outcome: "spam" };
	}
	switch (status.status) {
		case "delivered":
		case "sent":
			return { outcome: status.status };
		case "delivery_delayed":
			return { outcome: "delayed" };
		case "waiting":
		case "queued":
			return { outcome: "queued" };
		default:
			return { outcome: "unknown" };
	}
};

/** A sent email and what became of it. */
export const describeEmail = async (
	ctx: QueryCtx,
	email: Doc<"accountEmails">,
) => {
	const { outcome, reason } = await outcomeOf(ctx, email);
	return {
		id: email._id,
		externalId: email.externalId,
		kind: email.kind,
		sentAt: email.createdAt,
		outcome,
		reason,
		isProblem:
			outcome === "bounced" || outcome === "failed" || outcome === "spam",
	};
};

/** Once a password is chosen, no link sent before it may change it again. */
export const forgetPasswordLinks = async (
	ctx: MutationCtx,
	externalId: string,
) => {
	for (const email of await accountEmails(ctx, externalId).collect()) {
		if (!email.resetToken) {
			continue;
		}
		await ctx.runMutation(components.betterAuth.adapter.deleteMany, {
			input: {
				model: "verification",
				where: [
					{
						field: "identifier",
						value: `reset-password:${email.resetToken}`,
					},
				],
			},
			paginationOpts: { cursor: null, numItems: 10 },
		});
		await ctx.db.patch("accountEmails", email._id, { resetToken: undefined });
	}
};

/** The link that got them here was emailed, so the address is theirs. */
export const passwordChosenInternal = internalMutation({
	args: { externalId: v.string() },
	handler: async (ctx, args) => {
		await forgetPasswordLinks(ctx, args.externalId);
		await ctx.runMutation(components.betterAuth.adapter.updateOne, {
			input: {
				model: "user",
				where: [{ field: "_id", value: args.externalId }],
				update: { emailVerified: true },
			},
		});
	},
});

const EMAIL_LIFE_MS = 7 * 24 * 60 * 60 * 1000;
const BATCH = 100;

/** Keep each old email's outcome, then delete the email itself. */
export const deleteOldEmails = internalMutation({
	args: {},
	handler: async (ctx) => {
		// Settled a little early, so nothing is deleted before it is copied.
		const cutoff = Date.now() - EMAIL_LIFE_MS + 24 * 60 * 60 * 1000;
		const old = await ctx.db
			.query("accountEmails")
			.withIndex("by_outcome", (q) =>
				q.eq("outcome", undefined).lt("_creationTime", cutoff),
			)
			.take(BATCH);
		for (const email of old) {
			await ctx.db.patch("accountEmails", email._id, {
				...(await outcomeOf(ctx, email)),
				resetToken: undefined,
			});
		}
		if (old.length === BATCH) {
			await ctx.scheduler.runAfter(0, internal.email.deleteOldEmails);
			return;
		}
		const olderThan = EMAIL_LIFE_MS;
		await ctx.runMutation(components.resend.lib.cleanupOldEmails, {
			olderThan,
		});
		await ctx.runMutation(components.resend.lib.cleanupAbandonedEmails, {
			olderThan,
		});
		await finishJob(ctx, "emails", "Deleted emails older than a week");
	},
});

/**
 * Queue one auth email, from Better Auth's handlers. Never throws on missing
 * config: an auth flow must not fail because email isn't set up. The warning is
 * the tripwire. Says whether an email was queued.
 */
export const sendAuthEmail = async (
	ctx: ActionCtx,
	email: ObjectType<typeof emailFields>,
): Promise<boolean> => {
	if (!isEmailConfigured()) {
		console.warn(
			`[librium] RESEND_API_KEY unset; skipped "${email.subject}" email`,
		);
		return false;
	}
	await ctx.runMutation(internal.email.queueInternal, email);
	return true;
};
