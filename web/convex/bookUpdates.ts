import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
	action,
	internalAction,
	internalMutation,
	mutation,
} from "./_generated/server";
import { requireBookOwner } from "./authHelpers";
import { checkQuota, quotaExceededError } from "./quota";
import { r2 } from "./r2";
import { changeUsage } from "./usage";

// A newer file takes the place of a book's own, as for a web novel with new
// chapters. Everything that belongs to the book stays. The newer file has its own
// key, so that there is a whole one at every moment, whatever breaks off.

const DAY_MS = 24 * 60 * 60 * 1000;

const updateKey = (bookId: Id<"books">, contentHash: string) =>
	`books/${bookId}/book-${contentHash.slice(0, 16)}.epub`;

const refuse = (message: string) =>
	new ConvexError({ code: "update_refused" as const, message });

export const startUpdate = mutation({
	args: {
		bookId: v.id("books"),
		contentHash: v.string(),
		fileSize: v.number(),
	},
	handler: async (ctx, { bookId, contentHash, fileSize }) => {
		const { viewerId, book } = await requireBookOwner(ctx, bookId);
		if (!/^[a-f0-9]{64}$/.test(contentHash)) {
			throw new Error("Invalid content hash.");
		}
		if (!Number.isFinite(fileSize) || fileSize < 0) {
			throw new Error("Invalid file size.");
		}
		if (!book.epubKey) {
			throw refuse("This book isn't backed up yet. Try again in a moment.");
		}
		if (book.contentHash === contentHash) {
			throw refuse("This is the file that the book has already.");
		}
		const other = await ctx.db
			.query("books")
			.withIndex("by_owner_hash", (q) =>
				q.eq("ownerId", book.ownerId).eq("contentHash", contentHash),
			)
			.first();
		if (other) {
			throw refuse(
				`This file is in your library already, as "${other.title}".`,
			);
		}
		// Only so that nobody uploads in vain. finishUpdate decides, by the real size.
		const check = await checkQuota(ctx, viewerId, fileSize, bookId);
		if (!check.ok) {
			throw quotaExceededError(check.usedBytes, check.limitBytes);
		}
		const key = updateKey(bookId, contentHash);
		// Nothing else knows of a file whose upload was never finished.
		await ctx.scheduler.runAfter(DAY_MS, internal.bookUpdates.dropUnused, {
			key,
		});
		return await r2.generateUploadUrl(key);
	},
});

export const dropUnused = internalAction({
	args: { key: v.string() },
	handler: async (ctx, { key }) => {
		if (!(await ctx.runQuery(internal.maintenance.isKeyAttached, { key }))) {
			await r2.deleteObject(ctx, key);
		}
	},
});

/** The newer file is there: from now on it is the book's. */
export const attachUpdate = internalMutation({
	args: {
		bookId: v.id("books"),
		contentHash: v.string(),
		// The file that the device compared it with.
		replaces: v.optional(v.string()),
		verifiedSize: v.number(),
		sectionCount: v.number(),
		fileName: v.string(),
	},
	handler: async (
		ctx,
		args,
	): Promise<
		| { ok: true; oldKey: string | null }
		| { ok: false; usedBytes?: number; limitBytes?: number }
	> => {
		const { viewerId, book } = await requireBookOwner(ctx, args.bookId);
		const epubKey = updateKey(args.bookId, args.contentHash);
		if (book.epubKey === epubKey) {
			// The same again: the answer was lost.
			return { ok: true, oldKey: null };
		}
		if (book.contentHash !== args.replaces) {
			return { ok: false };
		}
		const check = await checkQuota(
			ctx,
			viewerId,
			args.verifiedSize,
			args.bookId,
		);
		if (!check.ok) {
			return { ...check, ok: false };
		}
		const patch = {
			epubKey,
			contentHash: args.contentHash,
			// From before files had a hash: any newer one is another.
			originalHash: book.originalHash ?? book.contentHash ?? "unknown",
			fileSize: args.verifiedSize,
			fileName: args.fileName,
			sectionCount: args.sectionCount,
			updatedAt: Date.now(),
		};
		await ctx.db.patch(args.bookId, patch);
		await changeUsage(ctx, viewerId, book, { ...book, ...patch });
		return { ok: true, oldKey: book.epubKey ?? null };
	},
});

export const finishUpdate = action({
	args: {
		bookId: v.id("books"),
		contentHash: v.string(),
		replaces: v.optional(v.string()),
		sectionCount: v.number(),
		fileName: v.string(),
	},
	handler: async (ctx, args): Promise<null> => {
		await ctx.runQuery(internal.books.assertBookOwner, { bookId: args.bookId });
		if (
			!/^[a-f0-9]{64}$/.test(args.contentHash) ||
			!Number.isInteger(args.sectionCount) ||
			args.sectionCount < 1
		) {
			throw new Error("Invalid update.");
		}
		const key = updateKey(args.bookId, args.contentHash);
		await r2.syncMetadata(ctx, key);
		const size = (await r2.getMetadata(ctx, key))?.size;
		if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
			throw new Error("Upload verification failed. Please try again.");
		}
		const result = await ctx.runMutation(internal.bookUpdates.attachUpdate, {
			...args,
			verifiedSize: size,
		});
		const gone = result.ok ? result.oldKey : key;
		if (gone) {
			try {
				await r2.deleteObject(ctx, gone);
			} catch (err) {
				// The daily sweep finds it.
				console.warn("[librium] old file not deleted:", err);
			}
		}
		if (!result.ok) {
			throw result.limitBytes === undefined
				? refuse("This book was updated on another device just now.")
				: quotaExceededError(result.usedBytes ?? 0, result.limitBytes);
		}
		return null;
	},
});
