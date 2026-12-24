import {
	type Auth,
	type PaginationResult,
	paginationOptsValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
	type ActionCtx,
	action,
	type MutationCtx,
	mutation,
	type QueryCtx,
	query,
} from "./_generated/server";
import { logAdminAction } from "./adminLog";
import { createAuth, siteUrl } from "./auth";
import { findSuspension } from "./authHelpers";
import { readSignupsOpen } from "./authPolicy";
import {
	findSupporterGrant,
	hasPaidSupporter,
	isBillingConfigured,
	type Plan,
	paidSubscription,
} from "./billing";
import {
	accountEmails,
	describeEmail,
	hasBounceReports,
	isEmailConfigured,
} from "./email";
import { limitBytesForPlan, quotaEnforced } from "./quota";

// Backend of the /admin page. These functions are PUBLIC endpoints that read
// across accounts, so every one of them must start with requireAdmin. The page
// shows sizes and counts, never what someone reads.
//
// The admin is the account whose email is ADMIN_EMAIL on the deployment. Unset
// means nobody. The email must also be confirmed: an unconfirmed address is
// only a claim, and anyone could sign up with one nobody has registered yet.

type Access = "none" | "unconfirmed" | "granted";

const adminEmail = (): string | undefined =>
	process.env.ADMIN_EMAIL?.trim().toLowerCase() || undefined;

const accessOf = async (ctx: { auth: Auth }): Promise<Access> => {
	const admin = adminEmail();
	const identity = await ctx.auth.getUserIdentity();
	if (!admin || identity?.email?.toLowerCase() !== admin) {
		return "none";
	}
	return identity.emailVerified === true ? "granted" : "unconfirmed";
};

const requireAdmin = async (ctx: { auth: Auth }): Promise<void> => {
	if ((await accessOf(ctx)) !== "granted") {
		throw new ConvexError("Only the site owner can do this.");
	}
};

/** Whether to show the admin link, and what the page should say. */
export const access = query({
	args: {},
	handler: async (ctx): Promise<Access> => accessOf(ctx),
});

export const siteStatus = query({
	args: {},
	handler: async (ctx) => {
		await requireAdmin(ctx);
		const payments: "off" | "test" | "live" = !isBillingConfigured()
			? "off"
			: process.env.POLAR_SERVER === "production"
				? "live"
				: "test";
		return {
			signupsOpen: await readSignupsOpen(ctx),
			payments,
			storageLimitsOn: quotaEnforced(),
			emailConfirmationRequired:
				process.env.REQUIRE_EMAIL_VERIFICATION === "true",
			emailConfigured: isEmailConfigured(),
			bounceReportsOn: hasBounceReports(),
			freeLimitBytes: limitBytesForPlan("free"),
			supporterLimitBytes: limitBytesForPlan("supporter"),
		};
	},
});

export const setSignupsOpen = mutation({
	args: { open: v.boolean() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const next = { signupsOpen: args.open, updatedAt: Date.now() };
		const existing = await ctx.db.query("siteSettings").first();
		if (existing) {
			await ctx.db.patch("siteSettings", existing._id, next);
		} else {
			await ctx.db.insert("siteSettings", next);
		}
		await logAdminAction(ctx, args.open ? "signupsOpened" : "signupsClosed");
	},
});

type AuthUser = {
	_id: string;
	email: string;
	name: string;
	emailVerified: boolean;
	createdAt: number;
};

// An invited account has no password until its owner chooses one.
const hasPassword = async (
	ctx: QueryCtx | ActionCtx,
	authUserId: string,
): Promise<boolean> => {
	const account: unknown = await ctx.runQuery(
		components.betterAuth.adapter.findOne,
		{
			model: "account",
			where: [
				{ field: "userId", value: authUserId },
				{ field: "providerId", value: "credential" },
			],
			select: ["_id"],
		},
	);
	return account !== null;
};

const RECENT_MS = 92 * 24 * 60 * 60 * 1000;

const accountRow = async (ctx: QueryCtx, authUser: AuthUser) => {
	const hasFreeSupporter = !!(await findSupporterGrant(ctx, authUser._id));
	const planOf = (hasPaid: boolean) => {
		const plan: Plan = hasFreeSupporter || hasPaid ? "supporter" : "free";
		return {
			plan,
			hasFreeSupporter,
			hasPaidSupporter: hasPaid,
			limitBytes: limitBytesForPlan(plan),
		};
	};
	const lastEmail = await accountEmails(ctx, authUser._id).first();
	const base = {
		id: authUser._id,
		email: authUser.email,
		name: authUser.name,
		emailConfirmed: authUser.emailVerified,
		createdAt: authUser.createdAt,
		isAdmin: authUser.email.toLowerCase() === adminEmail(),
		isSuspended: (await findSuspension(ctx, authUser._id)) !== null,
		lastEmail: lastEmail && (await describeEmail(ctx, lastEmail)),
	};
	const user = await ctx.db
		.query("users")
		.withIndex("by_external_id", (q) =>
			q.eq("authProvider", "better-auth").eq("externalId", authUser._id),
		)
		.first();
	// The app's own row appears the first time someone opens Librium signed in.
	if (!user) {
		return {
			...base,
			...planOf(false),
			hasSignedIn: false,
			isInvitePending: !(await hasPassword(ctx, authUser._id)),
			bookCount: 0,
			recentBookTimes: [],
			usedBytes: 0,
			lastReadAt: null,
		};
	}
	const books = await ctx.db
		.query("books")
		.withIndex("by_owner", (q) => q.eq("ownerId", user._id))
		.collect();
	const lastRead = await ctx.db
		.query("userBooks")
		.withIndex("by_user_activity", (q) => q.eq("userId", user._id))
		.order("desc")
		.first();
	return {
		...base,
		...planOf(await hasPaidSupporter(ctx, user._id)),
		hasSignedIn: true,
		isInvitePending: false,
		bookCount: books.length,
		// When the last three months' books were added, for the chart.
		recentBookTimes: books
			.map((book) => book.createdAt)
			.filter((time) => time > Date.now() - RECENT_MS),
		// Same rule as quota.attachedUsageBytes: only backed-up files count.
		usedBytes: books.reduce(
			(total, book) => total + (book.epubKey ? (book.fileSize ?? 0) : 0),
			0,
		),
		lastReadAt: lastRead?.lastActivityAt ?? null,
	};
};

export type AdminAccount = Awaited<ReturnType<typeof accountRow>>;

/**
 * Every account, newest first. Listed from the auth records, not the app's
 * users table, so people who signed up but never got in are visible too.
 */
export const listAccounts = query({
	args: { paginationOpts: paginationOptsValidator },
	handler: async (ctx, args): Promise<PaginationResult<AdminAccount>> => {
		await requireAdmin(ctx);
		const result: PaginationResult<AuthUser> = await ctx.runQuery(
			components.betterAuth.adapter.findMany,
			{
				model: "user",
				sortBy: { field: "createdAt", direction: "desc" },
				// All of it: endCursor is what keeps pages from overlapping when an
				// account is added or deleted while the list is open.
				paginationOpts: args.paginationOpts,
			},
		);
		return {
			page: await Promise.all(result.page.map((u) => accountRow(ctx, u))),
			isDone: result.isDone,
			continueCursor: result.continueCursor,
		};
	},
});

/** How many people read on each of the last three months' days. */
export const dailyReaders = query({
	args: {},
	handler: async (ctx) => {
		await requireAdmin(ctx);
		const days = await ctx.db
			.query("dailyStats")
			.withIndex("by_day", (q) => q.gt("day", Date.now() - RECENT_MS))
			.collect();
		return days.map(({ day, activeReaders }) => ({ day, activeReaders }));
	},
});

/** Every auth email sent, newest first. */
export const listEmails = query({
	args: { paginationOpts: paginationOptsValidator },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const result = await ctx.db
			.query("accountEmails")
			.order("desc")
			.paginate(args.paginationOpts);
		return {
			...result,
			page: await Promise.all(
				result.page.map((email) => describeEmail(ctx, email)),
			),
		};
	},
});

const logEntry = ({ _id, action, externalId, createdAt }: Doc<"adminLog">) => ({
	id: _id,
	action,
	externalId,
	createdAt,
});

/** What was done on this page lately, newest first. */
export const recentActions = query({
	args: {},
	handler: async (ctx) => {
		await requireAdmin(ctx);
		const entries = await ctx.db.query("adminLog").order("desc").take(300);
		return entries.map(logEntry);
	},
});

// "Chrome on Windows". The full text and the IP address stay on the server.
const describeDevice = (userAgent: string): string => {
	const find = (names: [RegExp, string][]) =>
		names.find(([pattern]) => pattern.test(userAgent))?.[1];
	const browser = find([
		[/Edg/, "Edge"],
		[/OPR|Opera/, "Opera"],
		[/Firefox|FxiOS/, "Firefox"],
		[/Chrome|CriOS/, "Chrome"],
		[/Safari/, "Safari"],
	]);
	const system = find([
		[/iPhone/, "iPhone"],
		[/iPad/, "iPad"],
		[/Android/, "Android"],
		[/Windows/, "Windows"],
		[/Mac OS/, "Mac"],
		[/CrOS/, "Chromebook"],
		[/Linux/, "Linux"],
	]);
	return browser && system
		? `${browser} on ${system}`
		: (browser ?? system ?? "Unknown device");
};

/** What the account's own page shows beyond its row in the list. */
export const accountDetail = query({
	args: { id: v.string() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const user = await ctx.db
			.query("users")
			.withIndex("by_external_id", (q) =>
				q.eq("authProvider", "better-auth").eq("externalId", args.id),
			)
			.first();
		const sessions: {
			page: { _id: string; userAgent?: string | null; updatedAt: number }[];
		} = await ctx.runQuery(components.betterAuth.adapter.findMany, {
			model: "session",
			where: [
				{ field: "userId", value: args.id },
				{ field: "expiresAt", operator: "gt", value: Date.now() },
			],
			paginationOpts: { numItems: 50, cursor: null },
		});
		const emails = await accountEmails(ctx, args.id).take(20);
		const entries = await ctx.db
			.query("adminLog")
			.withIndex("by_external_id", (q) => q.eq("externalId", args.id))
			.order("desc")
			.take(20);
		return {
			subscription: user && (await paidSubscription(ctx, user._id)),
			devices: sessions.page
				.map((session) => ({
					id: session._id,
					name: describeDevice(session.userAgent ?? ""),
					lastSeenAt: session.updatedAt,
				}))
				.sort((a, b) => b.lastSeenAt - a.lastSeenAt),
			emails: await Promise.all(
				emails.map((email) => describeEmail(ctx, email)),
			),
			actions: entries.map(logEntry),
		};
	},
});

const normalizeEmail = (raw: string): string => {
	const email = raw.trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		throw new ConvexError("That doesn't look like an email address.");
	}
	return email;
};

const findAuthUser = async (
	ctx: QueryCtx | MutationCtx | ActionCtx,
	email: string,
): Promise<AuthUser | null> =>
	await ctx.runQuery(components.betterAuth.adapter.findOne, {
		model: "user",
		where: [{ field: "email", value: email }],
	});

const sendLink = async (
	ctx: ActionCtx,
	email: string,
	invite?: { name: string },
) => {
	await createAuth(ctx, { invite }).api.requestPasswordReset({
		body: { email, redirectTo: `${siteUrl}/reset-password` },
	});
};

/**
 * Make an account for someone while sign-ups stay closed. No password exists
 * until they choose one through the emailed link, and only the inbox's owner
 * can open that link, so the email starts out confirmed.
 */
export const inviteAccount = action({
	args: { email: v.string(), name: v.string() },
	handler: async (ctx, args): Promise<{ emailSent: boolean }> => {
		await requireAdmin(ctx);
		const email = normalizeEmail(args.email);
		if (await findAuthUser(ctx, email)) {
			throw new ConvexError("That email already has an account.");
		}
		// One line, sane length: it goes into an email.
		const name = args.name.replace(/\s+/g, " ").trim().slice(0, 80);
		const now = Date.now();
		const user = await ctx.runMutation(components.betterAuth.adapter.create, {
			input: {
				model: "user",
				data: {
					email,
					name: name || email.split("@")[0],
					emailVerified: true,
					createdAt: now,
					updatedAt: now,
				},
			},
		});
		await ctx.runMutation(internal.adminLog.logInternal, {
			action: "invited",
			externalId: user._id,
		});
		await sendLink(ctx, email, { name });
		return { emailSent: isEmailConfigured() };
	},
});

/**
 * Give someone the Supporter plan without a payment, or take it back. Taking
 * it back never touches their books (see the quota rules); they just can't
 * add more until they are under the free limit. A paid subscription is
 * separate and unaffected.
 */
export const setFreeSupporter = mutation({
	args: { email: v.string(), free: v.boolean() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const user = await findAuthUser(ctx, normalizeEmail(args.email));
		if (!user) {
			throw new ConvexError("That account no longer exists.");
		}
		const grant = await findSupporterGrant(ctx, user._id);
		if (args.free === Boolean(grant)) {
			return;
		}
		await logAdminAction(
			ctx,
			args.free ? "supporterGiven" : "supporterRemoved",
			user._id,
		);
		if (!grant) {
			await ctx.db.insert("supporterGrants", {
				externalId: user._id,
				createdAt: Date.now(),
			});
		} else {
			await ctx.db.delete("supporterGrants", grant._id);
		}
	},
});

const endSessions = async (ctx: MutationCtx, authUserId: string) => {
	// Each round deletes what it reads, so always start from the top.
	for (let isDone = false; !isDone; ) {
		const result: { isDone: boolean } = await ctx.runMutation(
			components.betterAuth.adapter.deleteMany,
			{
				input: {
					model: "session",
					where: [{ field: "userId", value: authUserId }],
				},
				paginationOpts: { cursor: null, numItems: 100 },
			},
		);
		isDone = result.isDone;
	}
};

/**
 * Lock someone out without deleting anything, or let them back in. It ends
 * their sessions; auth.ts refuses new ones and requireViewerUserId refuses
 * writes. A subscription keeps running, so cancel that in Polar.
 */
export const setSuspended = mutation({
	args: { email: v.string(), suspended: v.boolean() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const email = normalizeEmail(args.email);
		if (email === adminEmail()) {
			throw new ConvexError("The admin account can't be suspended.");
		}
		const user = await findAuthUser(ctx, email);
		if (!user) {
			throw new ConvexError("That account no longer exists.");
		}
		const existing = await findSuspension(ctx, user._id);
		if (args.suspended !== (existing !== null)) {
			await logAdminAction(
				ctx,
				args.suspended ? "suspended" : "unsuspended",
				user._id,
			);
		}
		if (!args.suspended) {
			if (existing) {
				await ctx.db.delete("suspensions", existing._id);
			}
			return;
		}
		if (!existing) {
			await ctx.db.insert("suspensions", {
				externalId: user._id,
				createdAt: Date.now(),
			});
		}
		await endSessions(ctx, user._id);
	},
});

/** For a lost or shared device. Their password keeps working. */
export const signOutEverywhere = mutation({
	args: { email: v.string() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const user = await findAuthUser(ctx, normalizeEmail(args.email));
		if (!user) {
			throw new ConvexError("That account no longer exists.");
		}
		await endSessions(ctx, user._id);
		await logAdminAction(ctx, "signedOut", user._id);
	},
});

/**
 * Someone who was invited and never chose a password gets the invite again,
 * with a fresh week-long link. Everyone else gets a password reset.
 */
export const sendPasswordLink = action({
	args: { email: v.string() },
	handler: async (ctx, args): Promise<{ emailSent: boolean }> => {
		await requireAdmin(ctx);
		const email = normalizeEmail(args.email);
		const user = await findAuthUser(ctx, email);
		if (!user) {
			throw new ConvexError("That account no longer exists.");
		}
		// Without a name, the start of the address was saved as one.
		const name = user.name === user.email.split("@")[0] ? "" : user.name;
		const isReset = await hasPassword(ctx, user._id);
		await sendLink(ctx, email, isReset ? undefined : { name });
		await ctx.runMutation(internal.adminLog.logInternal, {
			action: isReset ? "passwordLinkSent" : "inviteResent",
			externalId: user._id,
		});
		return { emailSent: isEmailConfigured() };
	},
});

export const deleteAccount = action({
	args: { email: v.string() },
	handler: async (ctx, args): Promise<{ deletedBooks: number }> => {
		await requireAdmin(ctx);
		const email = normalizeEmail(args.email);
		if (email === adminEmail()) {
			throw new ConvexError("The admin account can't be deleted here.");
		}
		const { deletedBooks }: { deletedBooks: number } = await ctx.runAction(
			internal.admin.deleteUserAccount,
			{ email, confirm: "DELETE" },
		);
		await ctx.runMutation(internal.adminLog.logInternal, { action: "deleted" });
		return { deletedBooks };
	},
});
