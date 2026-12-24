import { ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import { getViewerUserId } from "./authHelpers";
import {
	getPlan,
	hasPaidSupporter,
	isBillingConfigured,
	type Plan,
} from "./billing";

// Cloud-storage quota plane. The free tier gets a fixed allowance of stored
// EPUB bytes; supporters (a Polar subscription, or given on the admin page)
// get a bigger one. Design rules,
// in order of importance:
//
//   1. NEVER harm existing data. Quota gates NEW uploads only — sync,
//      seeding, reading, export, and metadata edits are never quota-checked,
//      and a downgrade (or over-limit state) leaves every existing book
//      readable and exportable on every device.
//   2. The authority is the VERIFIED size in R2, not what the client claims.
//      registerImport's check on the declared size is a fast-fail courtesy;
//      finalizeUpload (books.ts) re-checks with the size R2 reports after
//      the upload, inside a mutation (serializable, so concurrent imports
//      can't race past the limit together).
//   3. Fail open on billing lookups: if the subscription read errors, treat
//      the user as free — never block reads, never grant paid limits by
//      accident.
//
// The admin page sets the limits and whether they apply (siteSettings), and can
// give one account a limit of its own (accountLimits). Until it has, the
// deployment's environment decides: QUOTA_ENFORCED, FREE_QUOTA_MB and
// SUPPORTER_QUOTA_MB.

const MB = 1024 * 1024;

const envInt = (name: string, fallback: number): number => {
	const raw = process.env[name];
	if (raw === undefined || raw === "") {
		return fallback;
	}
	const parsed = Number.parseInt(raw, 10);
	// 0 is a legitimate operator choice (shut a tier's uploads off entirely);
	// only garbage falls back — loudly, so a typo'd quota isn't silent.
	if (!Number.isFinite(parsed) || parsed < 0) {
		console.warn(
			`[librium] ${name}="${raw}" is not a valid MB value; using default ${fallback}`,
		);
		return fallback;
	}
	return parsed;
};

export type StorageLimits = {
	isOn: boolean;
	free: number;
	supporter: number;
};

export const storageLimits = async (
	ctx: QueryCtx | MutationCtx,
): Promise<StorageLimits> => {
	const settings = await ctx.db.query("siteSettings").first();
	const isOnByDefault = ["1", "true"].includes(
		process.env.QUOTA_ENFORCED ?? "",
	);
	return {
		isOn: settings?.limitsOn ?? isOnByDefault,
		free: settings?.freeLimitBytes ?? envInt("FREE_QUOTA_MB", 250) * MB,
		supporter:
			settings?.supporterLimitBytes ??
			envInt("SUPPORTER_QUOTA_MB", 10 * 1024) * MB,
	};
};

export const findAccountLimit = async (
	ctx: QueryCtx | MutationCtx,
	externalId: string,
) =>
	await ctx.db
		.query("accountLimits")
		.withIndex("by_external_id", (q) => q.eq("externalId", externalId))
		.first();

/** The account's own limit if it has one, otherwise its plan's. */
const limitOf = async (
	ctx: QueryCtx | MutationCtx,
	userId: Id<"users">,
	plan: Plan,
	limits: StorageLimits,
): Promise<number> => {
	const user = await ctx.db.get("users", userId);
	const own = user && (await findAccountLimit(ctx, user.externalId));
	return own ? own.bytes : limits[plan];
};

// Covers live outside the byte quota (fixed key per book, so they're bounded
// by count), but each upload gets a hard sanity cap so the cover key can't be
// used as a free storage side channel.
export const MAX_COVER_BYTES = 10 * MB;

/**
 * Bytes actually stored: sum of fileSize over books whose EPUB is attached.
 * Rows without epubKey are metadata-only (upload pending or failed) and
 * don't hold R2 storage. `excludeBookId` lets finalize re-attach a book
 * without double-counting itself.
 */
export const attachedUsageBytes = async (
	ctx: QueryCtx | MutationCtx,
	ownerId: Id<"users">,
	excludeBookId?: Id<"books">,
): Promise<number> => {
	const books = await ctx.db
		.query("books")
		.withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
		.collect();
	let total = 0;
	for (const book of books) {
		if (book._id === excludeBookId || !book.epubKey) {
			continue;
		}
		total += book.fileSize ?? 0;
	}
	return total;
};

export const quotaExceededError = (usedBytes: number, limitBytes: number) =>
	new ConvexError({
		code: "quota_exceeded" as const,
		usedBytes,
		limitBytes,
	});

export type QuotaCheck =
	{ ok: true } | { ok: false; usedBytes: number; limitBytes: number };

/**
 * THE quota policy — the fast-fail pre-check (registerImport) and the
 * authoritative verified-size check (attachVerified) both run exactly this,
 * so they cannot drift. Callers run it inside a mutation so the usage read
 * and the write commit atomically (Convex mutations are serializable).
 */
export const checkQuota = async (
	ctx: QueryCtx | MutationCtx,
	ownerId: Id<"users">,
	addBytes: number,
	excludeBookId?: Id<"books">,
): Promise<QuotaCheck> => {
	const limits = await storageLimits(ctx);
	if (!limits.isOn) {
		return { ok: true };
	}
	const plan = await getPlan(ctx, ownerId);
	const limit = await limitOf(ctx, ownerId, plan, limits);
	const used = await attachedUsageBytes(ctx, ownerId, excludeBookId);
	if (used + addBytes > limit) {
		return { ok: false, usedBytes: used, limitBytes: limit };
	}
	return { ok: true };
};

/** Throwing form of checkQuota, for callers with no bookkeeping to commit. */
export const assertWithinQuota = async (
	ctx: QueryCtx | MutationCtx,
	ownerId: Id<"users">,
	addBytes: number,
	excludeBookId?: Id<"books">,
): Promise<void> => {
	const check = await checkQuota(ctx, ownerId, addBytes, excludeBookId);
	if (!check.ok) {
		throw quotaExceededError(check.usedBytes, check.limitBytes);
	}
};

/** Storage panel data: usage, limit, and plan for the signed-in user. */
export const getStorage = query({
	args: {},
	handler: async (ctx) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return null;
		}
		const limits = await storageLimits(ctx);
		const plan = await getPlan(ctx, userId);
		return {
			usedBytes: await attachedUsageBytes(ctx, userId),
			limitBytes: limits.isOn ? await limitOf(ctx, userId, plan, limits) : null,
			plan,
			// Given on the admin page and not also paid for: there is no
			// subscription to manage.
			isFreeSupporter:
				plan === "supporter" && !(await hasPaidSupporter(ctx, userId)),
			enforced: limits.isOn,
			billingConfigured: isBillingConfigured(),
			// Both plans' allowances, independent of enforcement — the account
			// dialog shows what each plan includes, not just the active ceiling.
			freeLimitBytes: limits.free,
			supporterLimitBytes: limits.supporter,
		};
	},
});
