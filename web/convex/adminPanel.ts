import {
	type Auth,
	type PaginationResult,
	paginationOptsValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import {
	type ActionCtx,
	action,
	mutation,
	type QueryCtx,
	query,
} from "./_generated/server";
import { createAuth, siteUrl } from "./auth";
import { readSignupsOpen } from "./authPolicy";
import { getPlan, isBillingConfigured, type Plan } from "./billing";
import { isEmailConfigured } from "./email";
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
	},
});

type AuthUser = {
	_id: string;
	email: string;
	name: string;
	emailVerified: boolean;
	createdAt: number;
};

const accountRow = async (ctx: QueryCtx, authUser: AuthUser) => {
	const base = {
		id: authUser._id,
		email: authUser.email,
		name: authUser.name,
		emailConfirmed: authUser.emailVerified,
		createdAt: authUser.createdAt,
		isAdmin: authUser.email.toLowerCase() === adminEmail(),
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
			hasSignedIn: false,
			plan: "free" as Plan,
			bookCount: 0,
			usedBytes: 0,
			limitBytes: limitBytesForPlan("free"),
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
	const plan = await getPlan(ctx, user._id);
	return {
		...base,
		hasSignedIn: true,
		plan,
		bookCount: books.length,
		// Same rule as quota.attachedUsageBytes: only backed-up files count.
		usedBytes: books.reduce(
			(total, book) => total + (book.epubKey ? (book.fileSize ?? 0) : 0),
			0,
		),
		limitBytes: limitBytesForPlan(plan),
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
				paginationOpts: {
					numItems: args.paginationOpts.numItems,
					cursor: args.paginationOpts.cursor,
				},
			},
		);
		return {
			page: await Promise.all(result.page.map((u) => accountRow(ctx, u))),
			isDone: result.isDone,
			continueCursor: result.continueCursor,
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
	ctx: ActionCtx,
	email: string,
): Promise<AuthUser | null> =>
	await ctx.runQuery(components.betterAuth.adapter.findOne, {
		model: "user",
		where: [{ field: "email", value: email }],
	});

const sendLink = async (ctx: ActionCtx, email: string, invite: boolean) => {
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
		const now = Date.now();
		await ctx.runMutation(components.betterAuth.adapter.create, {
			input: {
				model: "user",
				data: {
					email,
					name: args.name.trim() || email.split("@")[0],
					emailVerified: true,
					createdAt: now,
					updatedAt: now,
				},
			},
		});
		await sendLink(ctx, email, true);
		return { emailSent: isEmailConfigured() };
	},
});

/** Email someone a link to choose a new password. */
export const sendPasswordLink = action({
	args: { email: v.string() },
	handler: async (ctx, args): Promise<{ emailSent: boolean }> => {
		await requireAdmin(ctx);
		const email = normalizeEmail(args.email);
		const user = await findAuthUser(ctx, email);
		if (!user) {
			throw new ConvexError("That account no longer exists.");
		}
		await sendLink(ctx, email, false);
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
		return { deletedBooks };
	},
});
