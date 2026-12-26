import {
	type PaginationResult,
	paginationOptsValidator,
	type WithoutSystemFields,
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
import { eraseAuthRows, startAccountDeletion } from "./admin";
import { logAdminAction } from "./adminLog";
import { createAuth, siteUrl } from "./auth";
import { endSessions, findSuspension, hasLiveSession } from "./authHelpers";
import { adminEmail, readSignupsOpen } from "./authPolicy";
import {
	findSupporterGrant,
	isBillingConfigured,
	missingBillingSettings,
	type PaidSubscription,
	type Plan,
	paidSubscription,
	subscriptionHistory,
} from "./billing";
import { collectsFromAll } from "./deviceLog";
import { describeDevice } from "./deviceName";
import {
	accountEmails,
	describeEmail,
	hasBounceReports,
	isEmailConfigured,
	sendAuthEmail,
} from "./email";
import { testEmail } from "./emailTemplates";
import { findAccountLimit, type StorageLimits, storageLimits } from "./quota";
import { RECENT_DAYS, usageOf } from "./usage";

// Backend of the /admin page. These functions are PUBLIC endpoints that read
// across accounts, so every one of them must start with requireAdmin. The page
// shows sizes and counts, never what someone reads.
//
// The admin is the account whose email is ADMIN_EMAIL on the deployment. Unset
// means nobody. The email must also be confirmed: an unconfirmed address is
// only a claim, and anyone could sign up with one nobody has registered yet.

type Access = "none" | "unconfirmed" | "granted";

type Ctx = QueryCtx | MutationCtx | ActionCtx;

const accessOf = async (ctx: Ctx): Promise<Access> => {
	const admin = adminEmail();
	const identity = await ctx.auth.getUserIdentity();
	if (!admin || identity?.email?.toLowerCase() !== admin) {
		return "none";
	}
	if (identity.emailVerified !== true) {
		return "unconfirmed";
	}
	return (await hasLiveSession(ctx)) ? "granted" : "none";
};

const requireAdmin = async (ctx: Ctx): Promise<void> => {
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
		const limits = await storageLimits(ctx);
		const payments: "off" | "test" | "incomplete" | "live" =
			!isBillingConfigured()
				? "off"
				: process.env.POLAR_SERVER !== "production"
					? "test"
					: missingBillingSettings().length > 0
						? "incomplete"
						: "live";
		return {
			signupsOpen: await readSignupsOpen(ctx),
			reportsFromAll: await collectsFromAll(ctx),
			payments,
			missingBillingSettings: missingBillingSettings(),
			storageLimitsOn: limits.isOn,
			emailConfirmationRequired:
				process.env.REQUIRE_EMAIL_VERIFICATION === "true",
			emailConfigured: isEmailConfigured(),
			bounceReportsOn: hasBounceReports(),
			ownerHasTwoStep: Boolean(
				(await findAuthUser(ctx, "email", adminEmail() ?? ""))
					?.twoFactorEnabled,
			),
			freeLimitBytes: limits.free,
			supporterLimitBytes: limits.supporter,
		};
	},
});

const changeSettings = async (
	ctx: MutationCtx,
	change: Partial<WithoutSystemFields<Doc<"siteSettings">>>,
) => {
	const existing = await ctx.db.query("siteSettings").first();
	if (existing) {
		await ctx.db.patch("siteSettings", existing._id, {
			...change,
			updatedAt: Date.now(),
		});
	} else {
		await ctx.db.insert("siteSettings", {
			// What applies now, so that setting something else doesn't change it.
			signupsOpen: await readSignupsOpen(ctx),
			...change,
			updatedAt: Date.now(),
		});
	}
};

export const setSignupsOpen = mutation({
	args: { open: v.boolean() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await changeSettings(ctx, { signupsOpen: args.open });
		await logAdminAction(ctx, args.open ? "signupsOpened" : "signupsClosed");
	},
});

/** Whose devices report faults: everyone's, or only the owner's. */
export const setReportsFromAll = mutation({
	args: { isOn: v.boolean() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await changeSettings(ctx, { reportsFromAll: args.isOn });
		await logAdminAction(
			ctx,
			args.isOn ? "reportsFromAll" : "reportsFromOwner",
		);
	},
});

const PROBLEMS_SHOWN = 100;
const REPORTS_SHOWN = 20;

/** What went wrong on people's devices, the latest first. */
export const listProblems = query({
	args: {},
	handler: async (ctx) => {
		await requireAdmin(ctx);
		const problems = await ctx.db
			.query("deviceProblems")
			.withIndex("by_last")
			.order("desc")
			.take(PROBLEMS_SHOWN);
		return problems.map(({ _id, key: _key, devices, ...problem }) => ({
			...problem,
			id: _id,
			devices: devices.length,
		}));
	},
});

/** The latest reports of one problem. */
export const listReports = query({
	args: { problemId: v.id("deviceProblems") },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const reports = await ctx.db
			.query("deviceReports")
			.withIndex("by_problem", (q) => q.eq("problemId", args.problemId))
			.order("desc")
			.take(REPORTS_SHOWN);
		return await withAddress(
			ctx,
			reports.map((report) => ({
				id: report._id,
				externalId: report.externalId,
				browser: report.browser,
				deviceKind: report.deviceKind,
				version: report.version,
				page: report.page,
				detail: report.detail,
				steps: report.steps,
				happenedAt: report.happenedAt,
			})),
		);
	},
});

/** Fixed problems move out of sight until they happen again. */
export const setProblemFixed = mutation({
	args: { problemId: v.id("deviceProblems"), isFixed: v.boolean() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		if (await ctx.db.get("deviceProblems", args.problemId)) {
			await ctx.db.patch("deviceProblems", args.problemId, {
				fixedAt: args.isFixed ? Date.now() : undefined,
			});
		}
	},
});

/** How fast the app was on each of the last three months' days. */
export const deviceSpeed = query({
	args: {},
	handler: async (ctx) => {
		await requireAdmin(ctx);
		const rows = await ctx.db
			.query("deviceDays")
			.withIndex("by_day", (q) => q.gt("day", Date.now() - RECENT_MS))
			.collect();
		return rows
			.filter((row) => row.ranges !== undefined)
			.map(({ day, browser, name, ranges }) => ({
				day,
				browser,
				name,
				ranges: ranges ?? [],
			}));
	},
});

type AuthUser = {
	_id: string;
	email: string;
	name: string;
	emailVerified: boolean;
	twoFactorEnabled?: boolean | null;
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

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_MS = RECENT_DAYS * DAY_MS;
// Enough to see that something is wrong, without counting forever.
const STUCK_LIMIT = 100;

const accountRow = async (
	ctx: QueryCtx,
	authUser: AuthUser,
	limits: StorageLimits,
) => {
	const hasFreeSupporter = !!(await findSupporterGrant(ctx, authUser._id));
	const ownLimit = await findAccountLimit(ctx, authUser._id);
	const planOf = (subscription: PaidSubscription | "none" | "unknown") => {
		const hasPaid = typeof subscription === "object";
		const plan: Plan = hasFreeSupporter || hasPaid ? "supporter" : "free";
		return {
			plan,
			hasFreeSupporter,
			hasPaidSupporter: hasPaid,
			// The lookup failed: they may be paying, so don't call them Free.
			isBillingUnknown: subscription === "unknown",
			limitBytes: ownLimit ? ownLimit.bytes : limits[plan],
			hasOwnLimit: ownLimit !== null,
		};
	};
	const lastEmail = await accountEmails(ctx, authUser._id).first();

	const suspension = await findSuspension(ctx, authUser._id);
	const base = {
		id: authUser._id,
		email: authUser.email,
		name: authUser.name,
		emailConfirmed: authUser.emailVerified,
		hasTwoStep: Boolean(authUser.twoFactorEnabled),
		createdAt: authUser.createdAt,
		isAdmin: authUser.email.toLowerCase() === adminEmail(),
		isSuspended: suspension !== null,
		suspendedReason: suspension?.reason ?? null,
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
			...planOf("none"),
			hasSignedIn: false,
			isInvitePending: !(await hasPassword(ctx, authUser._id)),
			bookCount: 0,
			stuckUploads: 0,
			addedDays: [],
			usedBytes: 0,
			lastReadAt: null,
		};
	}
	const usage = await usageOf(ctx, user._id);
	// Listed, but the file never made it to the cloud. A day is generous: a
	// device that went offline mid-upload finishes when it's back.
	const stuck = await ctx.db
		.query("books")
		.withIndex("by_owner_key", (q) =>
			q
				.eq("ownerId", user._id)
				.eq("epubKey", undefined)
				.lt("createdAt", Date.now() - DAY_MS),
		)
		.take(STUCK_LIMIT);
	const lastRead = await ctx.db
		.query("userBooks")
		.withIndex("by_user_progress", (q) => q.eq("userId", user._id))
		.order("desc")
		.first();
	return {
		...base,
		...planOf(await paidSubscription(ctx, user._id)),
		hasSignedIn: true,
		isInvitePending: false,
		bookCount: usage.books,
		usedBytes: usage.bytes,
		// For the chart of books added.
		addedDays: usage.addedDays,
		stuckUploads: stuck.length,
		// Progress, not activity: adding a book counts as activity too.
		lastReadAt: lastRead?.progressUpdatedAt ?? null,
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
		const limits = await storageLimits(ctx);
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
			page: await Promise.all(
				result.page.map((u) => accountRow(ctx, u, limits)),
			),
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

/** What the bucket held each day, and when the daily jobs last finished. */
export const serviceHealth = query({
	args: {},
	handler: async (ctx) => {
		await requireAdmin(ctx);
		const days = await ctx.db
			.query("storageDays")
			.withIndex("by_day", (q) => q.gt("day", Date.now() - RECENT_MS))
			.collect();
		const jobs = await ctx.db.query("jobRuns").collect();
		const stuck = await ctx.db
			.query("books")
			.withIndex("by_key", (q) =>
				q.eq("epubKey", undefined).lt("createdAt", Date.now() - DAY_MS),
			)
			.take(STUCK_LIMIT);
		return {
			stuckUploads: stuck.length,
			storage: days.map(({ day, bytes, files, coverBytes }) => ({
				day,
				bytes,
				files,
				coverBytes,
			})),
			jobs: jobs.map(({ name, finishedAt, note }) => ({
				name,
				finishedAt,
				note,
			})),
		};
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
			page: await withAddress(
				ctx,
				await Promise.all(
					result.page.map((email) => describeEmail(ctx, email)),
				),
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

/** Adds each entry's address. Null once the account is deleted. */
const withAddress = async <Entry extends { externalId?: string }>(
	ctx: QueryCtx,
	entries: Entry[],
): Promise<(Entry & { email: string | null })[]> => {
	const ids = [...new Set(entries.map((entry) => entry.externalId))];
	const emails = new Map(
		await Promise.all(
			ids.map(async (id) => {
				const user = id ? await findAuthUser(ctx, "_id", id) : null;
				return [id, user?.email ?? null] as const;
			}),
		),
	);
	return entries.map((entry) => ({
		...entry,
		email: emails.get(entry.externalId) ?? null,
	}));
};

/** What was done on this page and who joined, newest first. */
export const listActions = query({
	args: { paginationOpts: paginationOptsValidator },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const result = await ctx.db
			.query("adminLog")
			.withIndex("by_created")
			.order("desc")
			.paginate(args.paginationOpts);
		return {
			...result,
			page: await withAddress(ctx, result.page.map(logEntry)),
		};
	},
});

/** Everything the account's own page shows. */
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
		// Only userId has an index, so expired ones are dropped here.
		const sessions: {
			page: {
				_id: string;
				userAgent?: string | null;
				updatedAt: number;
				expiresAt: number;
			}[];
		} = await ctx.runQuery(components.betterAuth.adapter.findMany, {
			model: "session",
			where: [{ field: "userId", value: args.id }],
			paginationOpts: { numItems: 200, cursor: null },
		});
		const emails = await accountEmails(ctx, args.id).take(20);
		const notes = await ctx.db
			.query("accountNotes")
			.withIndex("by_external_id", (q) => q.eq("externalId", args.id))
			.order("desc")
			.collect();
		const entries = await ctx.db
			.query("adminLog")
			.withIndex("by_external_id", (q) => q.eq("externalId", args.id))
			.order("desc")
			.take(20);
		const authUser = await findAuthUser(ctx, "_id", args.id);
		return {
			account:
				authUser && (await accountRow(ctx, authUser, await storageLimits(ctx))),
			subscriptions: user ? await subscriptionHistory(ctx, user._id) : [],
			notes: notes.map(({ _id, text, createdAt }) => ({
				id: _id,
				text,
				createdAt,
			})),
			devices: sessions.page
				.filter((session) => session.expiresAt > Date.now())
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

// The rule Better Auth itself applies when it sends the link (zod's). A looser
// one would make an account that no link could ever reach.
const EMAIL =
	/^(?!\.)(?!.*\.\.)([a-z0-9_'+\-.]*)[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/;

const normalizeEmail = (raw: string): string => {
	const email = raw.trim().toLowerCase();
	if (!EMAIL.test(email)) {
		throw new ConvexError("That doesn't look like an email address.");
	}
	return email;
};

const findAuthUser = async (
	ctx: Ctx,
	field: "email" | "_id",
	value: string,
): Promise<AuthUser | null> =>
	await ctx.runQuery(components.betterAuth.adapter.findOne, {
		model: "user",
		where: [{ field, value }],
	});

// Accounts are named by id everywhere, so an action can only ever reach the
// one that was on screen, even if its address now belongs to someone else.
const requireAccount = async (ctx: Ctx, id: string): Promise<AuthUser> => {
	const user = await findAuthUser(ctx, "_id", id);
	if (!user) {
		throw new ConvexError("That account no longer exists.");
	}
	return user;
};

const requireOtherAccount = async (ctx: Ctx, id: string): Promise<AuthUser> => {
	const user = await requireAccount(ctx, id);
	if (user.email.toLowerCase() === adminEmail()) {
		throw new ConvexError("That can't be done to the admin account.");
	}
	return user;
};

export type LinkResult = "sent" | "emailNotSetUp" | "failed";

const sendLink = async (
	ctx: ActionCtx,
	email: string,
	invite?: { name: string },
): Promise<LinkResult> => {
	let isQueued = false;
	await createAuth(ctx, {
		invite,
		onLinkQueued: () => {
			isQueued = true;
		},
	}).api.requestPasswordReset({
		body: { email, redirectTo: `${siteUrl}/reset-password` },
	});
	if (isQueued) {
		return "sent";
	}
	return isEmailConfigured() ? "failed" : "emailNotSetUp";
};

/**
 * Make an account for someone while sign-ups stay closed. No password exists
 * until they choose one through the emailed link, and only the inbox's owner
 * can open that link, so the email starts out confirmed.
 */
export const inviteAccount = action({
	args: { email: v.string(), name: v.string() },
	handler: async (ctx, args): Promise<LinkResult> => {
		await requireAdmin(ctx);
		const email = normalizeEmail(args.email);
		if (await findAuthUser(ctx, "email", email)) {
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
		return await sendLink(ctx, email, { name });
	},
});

/**
 * Give someone the Supporter plan without a payment, or take it back. Taking
 * it back never touches their books (see the quota rules); they just can't
 * add more until they are under the free limit. A paid subscription is
 * separate and unaffected.
 */
export const setFreeSupporter = mutation({
	args: { id: v.string(), free: v.boolean() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await requireAccount(ctx, args.id);
		const grant = await findSupporterGrant(ctx, args.id);
		if (args.free === Boolean(grant)) {
			return;
		}
		if (grant) {
			await ctx.db.delete("supporterGrants", grant._id);
		} else {
			await ctx.db.insert("supporterGrants", {
				externalId: args.id,
				createdAt: Date.now(),
			});
		}
		await logAdminAction(
			ctx,
			args.free ? "supporterGiven" : "supporterRemoved",
			args.id,
		);
	},
});

/**
 * Lock someone out without deleting anything, or let them back in. It ends
 * their sessions and auth.ts refuses new ones. A subscription keeps running,
 * so cancel that in Polar.
 */
export const setSuspended = mutation({
	args: {
		id: v.string(),
		suspended: v.boolean(),
		reason: v.optional(v.string()),
	},
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await requireOtherAccount(ctx, args.id);
		const existing = await findSuspension(ctx, args.id);
		if (args.suspended === Boolean(existing)) {
			return;
		}
		if (existing) {
			await ctx.db.delete("suspensions", existing._id);
		} else {
			await ctx.db.insert("suspensions", {
				externalId: args.id,
				reason: args.reason?.trim().slice(0, NOTE_LENGTH) || undefined,
				createdAt: Date.now(),
			});
			await endSessions(ctx, args.id);
		}
		await logAdminAction(
			ctx,
			args.suspended ? "suspended" : "unsuspended",
			args.id,
		);
	},
});

const MB = 1024 * 1024;
// 100 TB, to catch a slip of the keyboard.
const MAX_LIMIT_MB = 100 * 1024 * 1024;

const limitBytes = (mb: number): number => {
	if (!Number.isInteger(mb) || mb < 0 || mb > MAX_LIMIT_MB) {
		throw new ConvexError("That isn't a size Librium can use as a limit.");
	}
	return mb * MB;
};

/**
 * What each plan may store, and whether that applies. Lowering a limit never
 * touches a book: people over it just can't add more (see quota.ts).
 */
export const setStorageLimits = mutation({
	args: { isOn: v.boolean(), freeMb: v.number(), supporterMb: v.number() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await changeSettings(ctx, {
			limitsOn: args.isOn,
			freeLimitBytes: limitBytes(args.freeMb),
			supporterLimitBytes: limitBytes(args.supporterMb),
		});
		await logAdminAction(ctx, "limitsChanged");
	},
});

/** Give one account a limit of its own. Null goes back to its plan's. */
export const setAccountLimit = mutation({
	args: { id: v.string(), mb: v.union(v.number(), v.null()) },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await requireAccount(ctx, args.id);
		const existing = await findAccountLimit(ctx, args.id);
		if (args.mb === null) {
			if (existing) {
				await ctx.db.delete("accountLimits", existing._id);
				await logAdminAction(ctx, "accountLimitCleared", args.id);
			}
			return;
		}
		const limit = {
			externalId: args.id,
			bytes: limitBytes(args.mb),
			createdAt: Date.now(),
		};
		if (existing) {
			await ctx.db.replace("accountLimits", existing._id, limit);
		} else {
			await ctx.db.insert("accountLimits", limit);
		}
		await logAdminAction(ctx, "accountLimitSet", args.id);
	},
});

/** The daily file sweep, now: removes files no book uses and measures. */
export const cleanUpFiles = action({
	args: {},
	handler: async (ctx): Promise<{ removed: number }> => {
		await requireAdmin(ctx);
		return await ctx.runAction(internal.maintenance.sweepOrphanedObjects, {});
	},
});

const NOTE_LENGTH = 2000;

/** Private notes, seen only here and deleted with the account. */
export const addNote = mutation({
	args: { id: v.string(), text: v.string() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await requireAccount(ctx, args.id);
		const text = args.text.trim().slice(0, NOTE_LENGTH);
		if (!text) {
			throw new ConvexError("Write something first.");
		}
		await ctx.db.insert("accountNotes", {
			externalId: args.id,
			text,
			createdAt: Date.now(),
		});
	},
});

export const deleteNote = mutation({
	args: { noteId: v.id("accountNotes") },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		if (await ctx.db.get("accountNotes", args.noteId)) {
			await ctx.db.delete("accountNotes", args.noteId);
		}
	},
});

/** For a lost or shared device. Their password keeps working. */
export const signOutEverywhere = mutation({
	args: { id: v.string() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await requireAccount(ctx, args.id);
		await endSessions(ctx, args.id);
		await logAdminAction(ctx, "signedOut", args.id);
	},
});

/**
 * For someone who lost both their phone and their backup codes, once the owner
 * is sure it's them. Not for the admin's own account: whoever holds an open
 * admin page could otherwise drop its protection without the password.
 */
export const turnOffTwoStep = mutation({
	args: { id: v.string() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		const user = await requireOtherAccount(ctx, args.id);
		if (!user.twoFactorEnabled) {
			return;
		}
		await eraseAuthRows(ctx, "twoFactor", "userId", args.id);
		await ctx.runMutation(components.betterAuth.adapter.updateOne, {
			input: {
				model: "user",
				where: [{ field: "_id", value: args.id }],
				update: { twoFactorEnabled: false },
			},
		});
		await logAdminAction(ctx, "twoStepOff", args.id);
	},
});

/**
 * Someone who was invited and never chose a password gets the invite again,
 * with a fresh week-long link. Everyone else gets a password reset.
 */
export const sendPasswordLink = action({
	args: { id: v.string() },
	handler: async (ctx, args): Promise<LinkResult> => {
		await requireAdmin(ctx);
		const user = await requireAccount(ctx, args.id);
		// Without a name, the start of the address was saved as one.
		const name = user.name === user.email.split("@")[0] ? "" : user.name;
		const isReset = await hasPassword(ctx, user._id);
		const result = await sendLink(
			ctx,
			user.email,
			isReset ? undefined : { name },
		);
		if (result === "sent") {
			await ctx.runMutation(internal.adminLog.logInternal, {
				action: isReset ? "passwordLinkSent" : "inviteResent",
				externalId: user._id,
			});
		}
		return result;
	},
});

/** Email someone the link that confirms their address again. */
export const sendConfirmation = action({
	args: { id: v.string() },
	handler: async (ctx, args): Promise<LinkResult> => {
		await requireAdmin(ctx);
		const user = await requireAccount(ctx, args.id);
		if (user.emailVerified) {
			throw new ConvexError("That address is already confirmed.");
		}
		let isQueued = false;
		try {
			await createAuth(ctx, {
				onLinkQueued: () => {
					isQueued = true;
				},
			}).api.sendVerificationEmail({ body: { email: user.email } });
		} catch (err) {
			console.error("[librium] confirmation email failed:", err);
		}
		if (!isQueued) {
			return isEmailConfigured() ? "failed" : "emailNotSetUp";
		}
		await ctx.runMutation(internal.adminLog.logInternal, {
			action: "confirmationSent",
			externalId: user._id,
		});
		return "sent";
	},
});

/** The owner checks that email works before relying on it. */
export const sendTestEmail = action({
	args: {},
	handler: async (ctx): Promise<LinkResult> => {
		await requireAdmin(ctx);
		const identity = await ctx.auth.getUserIdentity();
		if (!identity?.email) {
			throw new ConvexError("Your account has no email address.");
		}
		try {
			const isQueued = await sendAuthEmail(ctx, {
				externalId: identity.subject,
				kind: "test",
				to: identity.email,
				...testEmail(`${siteUrl}/admin?tab=emails`),
			});
			return isQueued ? "sent" : "emailNotSetUp";
		} catch (err) {
			console.error("[librium] test email failed:", err);
			return "failed";
		}
	},
});

/** Access ends at once. Books and reading data follow in the background. */
export const deleteAccount = mutation({
	args: { id: v.string() },
	handler: async (ctx, args) => {
		await requireAdmin(ctx);
		await startAccountDeletion(ctx, await requireOtherAccount(ctx, args.id));
		await logAdminAction(ctx, "deleted");
	},
});
