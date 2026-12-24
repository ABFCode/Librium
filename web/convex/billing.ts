import { Polar } from "@convex-dev/polar";
import { ConvexError } from "convex/values";
import { components, internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalQuery, query } from "./_generated/server";
import { hasLiveSession, requireViewerUserId } from "./authHelpers";

// Polar is the merchant of record: it is the seller, handles global VAT/sales
// tax, refunds, and receipts, and pays out. This module is the only place
// that talks to it. Everything degrades to the free plan when Polar isn't
// configured (POLAR_ORGANIZATION_TOKEN unset), so the app runs unchanged
// without a billing account — and quota.ts fails open to "free" on any
// billing read error, so a Polar outage can never block reads or grant paid
// limits by accident.
//
// Deployment env vars:
//   POLAR_ORGANIZATION_TOKEN  org access token (sandbox or production org)
//   POLAR_WEBHOOK_SECRET      webhook endpoint secret
//   POLAR_SERVER              "sandbox" | "production" (default sandbox)
//   POLAR_PRODUCT_SUPPORTER   product id of the yearly Supporter subscription

export type Plan = "free" | "supporter";

export const isBillingConfigured = (): boolean =>
	Boolean(process.env.POLAR_ORGANIZATION_TOKEN);

/** What checkout still needs before anyone could really pay. */
export const missingBillingSettings = (): string[] =>
	[
		"POLAR_ORGANIZATION_TOKEN",
		"POLAR_PRODUCT_SUPPORTER",
		"POLAR_WEBHOOK_SECRET",
	].filter((name) => !process.env[name]);

const supporterProductId = (): string | undefined =>
	process.env.POLAR_PRODUCT_SUPPORTER || undefined;

export const polar = new Polar<DataModel>(components.polar, {
	// Products are optional here — the checkout link takes explicit product
	// ids, and plan resolution treats any active subscription as Supporter
	// (single-product org).
	getUserInfo: async (ctx): Promise<{ userId: string; email: string }> => {
		// Only Polar's action-based APIs (checkout, portal) call this, so
		// runQuery is always available. The explicit annotation breaks the
		// type cycle (polar → internal.billing → polar).
		const info: { userId: string; email: string } = await (
			ctx as ActionCtx
		).runQuery(internal.billing.viewerBillingInfo);
		return info;
	},
});

/**
 * Identity Polar bills against. Email is required: Polar customers are
 * keyed by it for receipts and the customer portal.
 */
export const viewerBillingInfo = internalQuery({
	args: {},
	handler: async (ctx) => {
		if (!(await hasLiveSession(ctx))) {
			throw new Error("Unauthenticated");
		}
		const userId = await requireViewerUserId(ctx);
		const user = await ctx.db.get(userId);
		// Polar finds customers by address, so an unconfirmed one could be
		// someone else's, subscription and receipts included.
		const authUser: { emailVerified: boolean } | null =
			user &&
			(await ctx.runQuery(components.betterAuth.adapter.findOne, {
				model: "user",
				where: [{ field: "_id", value: user.externalId }],
			}));
		if (!authUser?.emailVerified) {
			throw new ConvexError("Confirm your email address before subscribing.");
		}
		const email = user?.email ?? (await ctx.auth.getUserIdentity())?.email;
		if (!email) {
			throw new Error(
				"Your account has no email address, which billing requires.",
			);
		}
		return { userId: userId as string, email };
	},
});

const ACTIVE_STATUSES = new Set(["active", "trialing"]);

/** The free Supporter plan given on the admin page, if any. */
export const findSupporterGrant = async (
	ctx: QueryCtx | MutationCtx,
	externalId: string,
) =>
	await ctx.db
		.query("supporterGrants")
		.withIndex("by_external_id", (q) => q.eq("externalId", externalId))
		.first();

export const hasFreeSupporter = async (
	ctx: QueryCtx | MutationCtx,
	userId: Id<"users">,
): Promise<boolean> => {
	const user = await ctx.db.get("users", userId);
	return user !== null && !!(await findSupporterGrant(ctx, user.externalId));
};

/** The user's current plan: Supporter if it was given to them or paid for. */
export const getPlan = async (
	ctx: QueryCtx | MutationCtx,
	userId: Id<"users">,
): Promise<Plan> =>
	(await hasFreeSupporter(ctx, userId)) || (await hasPaidSupporter(ctx, userId))
		? "supporter"
		: "free";

/**
 * Whether a subscription is active. Reads the component's webhook-synced
 * subscription table (no network call). Fails open to false: a missing or
 * errored read must never block anything, and can only under-grant, never
 * over-grant.
 */
export const hasPaidSupporter = async (
	ctx: QueryCtx | MutationCtx,
	userId: Id<"users">,
): Promise<boolean> =>
	typeof (await paidSubscription(ctx, userId)) === "object";

export type PaidSubscription = { endsAt: string | null; isCancelled: boolean };

/** "unknown" when the lookup failed, which the admin page must not call Free. */
export const paidSubscription = async (
	ctx: QueryCtx | MutationCtx,
	userId: Id<"users">,
): Promise<PaidSubscription | "none" | "unknown"> => {
	if (!isBillingConfigured()) {
		return "none";
	}
	try {
		const sub = await polar.getCurrentSubscription(ctx, {
			userId: userId as string,
		});
		return sub !== null && ACTIVE_STATUSES.has(sub.status)
			? {
					endsAt: sub.currentPeriodEnd,
					isCancelled: sub.cancelAtPeriodEnd,
				}
			: "none";
	} catch (err) {
		// Fail open, but NEVER silently: the known trap is a subscription row
		// whose product isn't in the component's products table (products sync
		// via product.* webhooks or billing:syncProducts) — that throws here,
		// and swallowing it invisibly would leave a PAYING user on the free
		// plan. The warn is the tripwire.
		console.warn("[librium] plan lookup failed; treating as unpaid:", err);
		return "unknown";
	}
};

/**
 * Every subscription this person ever had, newest first, for answering "I paid
 * but it didn't work". Null when the lookup failed.
 */
export const subscriptionHistory = async (
	ctx: QueryCtx,
	userId: Id<"users">,
) => {
	if (!isBillingConfigured()) {
		return [];
	}
	try {
		const all = await ctx.runQuery(
			components.polar.lib.listAllUserSubscriptions,
			{ userId },
		);
		return all
			.map((sub) => ({
				id: sub.id,
				customerId: sub.customerId,
				status: sub.status,
				startedAt: sub.startedAt ?? sub.createdAt,
				periodEndsAt: sub.currentPeriodEnd,
				endedAt: sub.endedAt,
				willCancel: sub.cancelAtPeriodEnd,
				amountCents: sub.amount,
				currency: sub.currency,
				interval: sub.recurringInterval,
			}))
			.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
	} catch (err) {
		console.warn("[librium] subscription history lookup failed:", err);
		return null;
	}
};

/** Frontend billing config: whether checkout is possible and for what. */
export const getConfig = query({
	args: {},
	handler: async (ctx) => {
		const configured = isBillingConfigured();
		const productId = supporterProductId() ?? null;
		// Real price from the synced product catalog (billing:syncProducts /
		// product webhooks) so the UI never hardcodes an amount that could
		// drift from what checkout actually charges. Absent price is fine —
		// the dialog just omits it.
		let price: {
			amountCents: number;
			currency: string;
			interval: string | null;
		} | null = null;
		if (configured && productId) {
			try {
				const products = await polar.listProducts(ctx);
				const product = products.find((p) => p.id === productId);
				const withAmount = product?.prices?.find(
					(p) => typeof p.priceAmount === "number",
				);
				if (product && typeof withAmount?.priceAmount === "number") {
					price = {
						amountCents: withAmount.priceAmount,
						currency: withAmount.priceCurrency ?? "usd",
						interval: product.recurringInterval ?? null,
					};
				}
			} catch {
				// Catalog not synced yet — price stays null, checkout still works.
			}
		}
		return { configured, supporterProductId: productId, price };
	},
});

// Checkout + customer-portal actions consumed by the CheckoutLink /
// CustomerPortalLink components. These throw if Polar is unconfigured —
// the UI only renders them when getConfig says billing is live.
// Deliberately NOT exporting polar.api()'s cancel/changeCurrentSubscription:
// they'd be live public endpoints with no consumer — cancellation goes
// through the Polar customer portal, the flow the dialog copy promises.
export const { generateCheckoutLink, generateCustomerPortalUrl } = polar.api();

/**
 * Pull the org's product catalog into the component's tables. Run once
 * after configuring env vars (`npx convex run billing:syncProducts`):
 * getCurrentSubscription joins subscriptions against this table, and a
 * product created BEFORE the webhook endpoint existed is otherwise absent —
 * which would make a paying supporter resolve to the free plan.
 */
export const syncProducts = internalAction({
	args: {},
	handler: async (ctx) => {
		if (!isBillingConfigured()) {
			throw new Error("Polar is not configured (POLAR_ORGANIZATION_TOKEN).");
		}
		await polar.syncProducts(ctx);
	},
});
