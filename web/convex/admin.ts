import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { endSessions, findSuspension } from "./authHelpers";
import { findSupporterGrant } from "./billing";
import { bookAssetKey } from "./books";
import { accountEmails, forgetPasswordLinks } from "./email";
import { findAccountLimit } from "./quota";
import { r2 } from "./r2";

// Note: blobs live in R2 now; this clears Convex rows only. Orphaned R2
// objects from a full reset are dev debris — clear the bucket manually (or
// via lifecycle rules) if it matters. Internal-only means browser clients can
// never invoke it, even if an operator misconfigures an environment flag.
export const resetAllData = internalMutation({
	args: { confirm: v.string() },
	handler: async (ctx, args) => {
		if (args.confirm !== "RESET") {
			throw new Error("Confirmation required.");
		}
		const bookmarks = await ctx.db.query("bookmarks").collect();
		for (const bookmark of bookmarks) {
			await ctx.db.delete(bookmark._id);
		}

		const userBooks = await ctx.db.query("userBooks").collect();
		for (const entry of userBooks) {
			await ctx.db.delete(entry._id);
		}

		const progressHistory = await ctx.db.query("progressHistory").collect();
		for (const checkpoint of progressHistory) {
			await ctx.db.delete(checkpoint._id);
		}

		const userSettings = await ctx.db.query("userSettings").collect();
		for (const setting of userSettings) {
			await ctx.db.delete(setting._id);
		}

		const collectionBooks = await ctx.db.query("collectionBooks").collect();
		for (const membership of collectionBooks) {
			await ctx.db.delete(membership._id);
		}

		const collections = await ctx.db.query("collections").collect();
		for (const collection of collections) {
			await ctx.db.delete(collection._id);
		}

		const highlights = await ctx.db.query("highlights").collect();
		for (const highlight of highlights) {
			await ctx.db.delete(highlight._id);
		}

		const textRules = await ctx.db.query("textRules").collect();
		for (const rule of textRules) {
			await ctx.db.delete(rule._id);
		}

		const books = await ctx.db.query("books").collect();
		for (const book of books) {
			// Legacy pre-R2 rows stored the cover in Convex storage.
			const legacyCover = (book as unknown as { coverStorageId?: never })
				.coverStorageId;
			if (legacyCover) {
				await ctx.storage.delete(legacyCover).catch(() => {});
			}
			await ctx.db.delete(book._id);
		}

		const usages = await ctx.db.query("accountUsage").collect();
		for (const usage of usages) {
			await ctx.db.delete(usage._id);
		}
		const users = await ctx.db.query("users").collect();
		for (const user of users) {
			await ctx.db.delete(user._id);
		}

		const grants = await ctx.db.query("supporterGrants").collect();
		for (const grant of grants) {
			await ctx.db.delete(grant._id);
		}
		const limits = await ctx.db.query("accountLimits").collect();
		for (const limit of limits) {
			await ctx.db.delete(limit._id);
		}
		const suspensions = await ctx.db.query("suspensions").collect();
		for (const suspension of suspensions) {
			await ctx.db.delete(suspension._id);
		}
		const notes = await ctx.db.query("accountNotes").collect();
		for (const note of notes) {
			await ctx.db.delete(note._id);
		}
		const emails = await ctx.db.query("accountEmails").collect();
		for (const email of emails) {
			await ctx.db.delete(email._id);
		}

		for (const table of [
			"deviceReports",
			"deviceProblems",
			"deviceDays",
		] as const) {
			for (const row of await ctx.db.query(table).collect()) {
				await ctx.db.delete(row._id);
			}
		}

		// Legacy tables from pre-R2 schemas: rows here block pushing a schema
		// that no longer declares them, and their Convex-storage blobs would
		// otherwise be orphaned. Safe to remove once nothing references them.
		const legacyTables = ["sections", "bookAssets", "bookFiles", "importJobs"];
		for (const table of legacyTables) {
			try {
				const rows = await ctx.db.query(table as never).collect();
				for (const row of rows) {
					const r = row as unknown as {
						_id: never;
						storageId?: never;
						contentStorageId?: never;
					};
					if (r.storageId) {
						await ctx.storage.delete(r.storageId).catch(() => {});
					}
					if (r.contentStorageId) {
						await ctx.storage.delete(r.contentStorageId).catch(() => {});
					}
					await ctx.db.delete(r._id);
				}
			} catch {
				// Table no longer exists — nothing to clean.
			}
		}

		return { ok: true };
	},
});

// ── Account deletion ─────────────────────────────────────────────────────
// Fulfills the privacy-page promise ("email hello@librium.dev and it will
// be done within 30 days"), from the admin page or by hand:
//
//   npx convex run admin:deleteUserAccount \
//     '{"email":"person@example.com","confirm":"DELETE"}' --prod
//
// The first transaction ends all access and frees the email address. The books
// and reading data, too much for one transaction, then go in batches. Convex
// runs each scheduled batch exactly once, so an interruption can't strand
// anything. Everything is found by the auth user's id, never by address: a new
// account can have the old address by the time the last batch runs.
//
// Deliberately NOT touched: the Polar customer. Polar is the merchant of
// record and retains billing records for tax/legal compliance. Cancel any
// active subscription in the Polar dashboard first. Emails already sent are
// deleted within a week by a daily job (email.ts).

export const eraseAuthRows = async (
	ctx: MutationCtx,
	model: "account" | "verification" | "twoFactor" | "user",
	field: string,
	value: string,
) => {
	for (let isDone = false; !isDone; ) {
		// The adapter's argument types can't express a model chosen at runtime.
		// The shapes are validated on the other side regardless.
		const result: { isDone: boolean } = await ctx.runMutation(
			components.betterAuth.adapter.deleteMany,
			{
				input: { model, where: [{ field, value }] },
				paginationOpts: { cursor: null, numItems: 100 },
			} as never,
		);
		isDone = result.isDone;
	}
};

export const startAccountDeletion = async (
	ctx: MutationCtx,
	user: { _id: string; email: string },
): Promise<void> => {
	const externalId = user._id;
	await endSessions(ctx, externalId);
	await forgetPasswordLinks(ctx, externalId);
	await eraseAuthRows(ctx, "account", "userId", externalId);
	await eraseAuthRows(ctx, "twoFactor", "userId", externalId);
	await eraseAuthRows(ctx, "verification", "identifier", user.email);
	await eraseAuthRows(ctx, "user", "_id", externalId);

	const grant = await findSupporterGrant(ctx, externalId);
	if (grant) {
		await ctx.db.delete("supporterGrants", grant._id);
	}
	const limit = await findAccountLimit(ctx, externalId);
	if (limit) {
		await ctx.db.delete("accountLimits", limit._id);
	}
	const suspension = await findSuspension(ctx, externalId);
	if (suspension) {
		await ctx.db.delete("suspensions", suspension._id);
	}
	const notes = await ctx.db
		.query("accountNotes")
		.withIndex("by_external_id", (q) => q.eq("externalId", externalId))
		.collect();
	for (const note of notes) {
		await ctx.db.delete("accountNotes", note._id);
	}
	for (const email of await accountEmails(ctx, externalId).collect()) {
		await ctx.db.delete("accountEmails", email._id);
	}
	await ctx.scheduler.runAfter(0, internal.deviceLog.eraseAccount, {
		externalId,
	});
	await ctx.scheduler.runAfter(0, internal.admin.eraseLibraryInternal, {
		externalId,
	});
};

const ERASE_BOOKS = 50;
const ERASE_ROWS = 500;

/** One batch of an account's books and reading data. Reschedules until done. */
export const eraseLibraryInternal = internalMutation({
	args: { externalId: v.string() },
	handler: async (ctx, args) => {
		const user = await ctx.db
			.query("users")
			.withIndex("by_external_id", (q) =>
				q.eq("authProvider", "better-auth").eq("externalId", args.externalId),
			)
			.first();
		if (!user) {
			return;
		}
		const userId = user._id;
		const again = () =>
			ctx.scheduler.runAfter(0, internal.admin.eraseLibraryInternal, args);

		const books = await ctx.db
			.query("books")
			.withIndex("by_owner", (q) => q.eq("ownerId", userId))
			.take(ERASE_BOOKS);
		for (const book of books) {
			// Derived keys, unconditionally: a book deleted mid-import may hold
			// objects its row never recorded.
			await r2.deleteObject(ctx, bookAssetKey(book._id, "epub"));
			await r2.deleteObject(ctx, bookAssetKey(book._id, "cover"));
			await ctx.db.delete("books", book._id);
		}
		if (books.length > 0) {
			await again();
			return;
		}

		const { db } = ctx;
		const nextRows = [
			() =>
				db
					.query("userBooks")
					.withIndex("by_user_book", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("progressHistory")
					.withIndex("by_user_book_recorded", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("bookmarks")
					.withIndex("by_user_book", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("collectionBooks")
					.withIndex("by_user", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("collections")
					.withIndex("by_user", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("highlights")
					.withIndex("by_user_book", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("textRules")
					.withIndex("by_user_key", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("userSettings")
					.withIndex("by_user", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
			() =>
				db
					.query("catalogDownloads")
					.withIndex("by_user", (q) => q.eq("userId", userId))
					.take(ERASE_ROWS),
		];
		for (const next of nextRows) {
			const rows = await next();
			for (const row of rows) {
				await db.delete(row._id);
			}
			if (rows.length > 0) {
				await again();
				return;
			}
		}
		const usage = await db
			.query("accountUsage")
			.withIndex("by_user", (q) => q.eq("userId", userId))
			.first();
		if (usage) {
			await db.delete("accountUsage", usage._id);
		}
		await db.delete("users", userId);
	},
});

export const deleteUserAccount = internalMutation({
	args: { email: v.string(), confirm: v.string() },
	handler: async (ctx, args) => {
		if (args.confirm !== "DELETE") {
			throw new Error('Pass confirm: "DELETE" to delete an account.');
		}
		const user: { _id: string; email: string } | null = await ctx.runQuery(
			components.betterAuth.adapter.findOne,
			{ model: "user", where: [{ field: "email", value: args.email }] },
		);
		if (!user) {
			throw new Error(`No user with email ${args.email}.`);
		}
		await startAccountDeletion(ctx, user);
	},
});
