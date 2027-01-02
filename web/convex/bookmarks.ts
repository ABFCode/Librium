import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
	getViewerUserId,
	requireBookOwner,
	requireViewerUserId,
} from "./authHelpers";
import { fileOfBook } from "./edition";
import { cleanMark, placeMark } from "./placeMark";
import {
	cleanDeviceId,
	isRepeat,
	nextServerVersion,
	rejectsStaleBase,
} from "./syncVersion";

export const listByUserBook = query({
	args: {
		bookId: v.id("books"),
		// Not from a Librium before places had editions.
		knowsEditions: v.optional(v.literal(true)),
	},
	handler: async (ctx, args) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return [];
		}
		// Graceful when the book was deleted — see userBooks.getUserBook.
		const book = await ctx.db.get(args.bookId);
		if (!book || book.ownerId !== userId) {
			return [];
		}
		const rows = await ctx.db
			.query("bookmarks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.collect();
		return args.knowsEditions
			? rows
			: // Others would lead anywhere in the text that it has.
				rows.filter((row) => row.deletedAt || !row.mark?.edition);
	},
});

export const createBookmark = mutation({
	args: {
		bookId: v.id("books"),
		sectionIndex: v.number(),
		blockIndex: v.number(),
		offset: v.number(),
		mark: v.optional(placeMark),
		// See updateProgress.
		knowsEditions: v.optional(v.literal(true)),
		label: v.optional(v.string()),
		// Client-generated key: retried offline pushes create exactly one row.
		clientKey: v.optional(v.string()),
		createdAt: v.optional(v.number()),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const { book } = await requireBookOwner(ctx, args.bookId);
		if (!args.mark && !args.knowsEditions && fileOfBook(book) !== "") {
			// It is sent again by the next version of Librium.
			throw new Error("Please reload Librium to save this bookmark.");
		}
		const now = Date.now();
		if (args.clientKey) {
			const existing = await ctx.db
				.query("bookmarks")
				.withIndex("by_user_book", (q) =>
					q.eq("userId", userId).eq("bookId", args.bookId),
				)
				.collect();
			const match = existing.find((b) => b.clientKey === args.clientKey);
			if (match) {
				return match._id;
			}
		}
		return await ctx.db.insert("bookmarks", {
			userId,
			bookId: args.bookId,
			sectionIndex: args.sectionIndex,
			blockIndex: args.blockIndex,
			offset: args.offset,
			mark: cleanMark(args.mark),
			label: args.label,
			createdAt: args.createdAt ?? now,
			clientKey: args.clientKey,
			updatedAt: now,
		});
	},
});

export const renameBookmark = mutation({
	args: {
		bookmarkId: v.id("bookmarks"),
		// Absent: no label.
		label: v.optional(v.string()),
		// The label version this device last saw. 0: the one it was made with.
		baseServerTime: v.number(),
		deviceId: v.string(),
		edit: v.optional(v.number()),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const bookmark = await ctx.db.get(args.bookmarkId);
		// A delete always beats a rename.
		if (!bookmark || bookmark.deletedAt !== undefined) {
			return null;
		}
		if (bookmark.userId !== userId) {
			throw new Error("Not authorized to rename this bookmark.");
		}
		const current = bookmark.labelUpdatedAt ?? 0;
		const deviceId = cleanDeviceId(args.deviceId);
		const versions = {
			baseServerTime: args.baseServerTime,
			currentServerTime: current,
			currentWriterDeviceId: bookmark.labelDeviceId,
			requestDeviceId: deviceId,
			currentEdit: bookmark.labelEdit,
			edit: args.edit,
		};
		const isKnown = isRepeat(versions);
		if (isKnown || rejectsStaleBase(versions)) {
			return { accepted: isKnown, serverTime: current, label: bookmark.label };
		}
		const now = nextServerVersion(current);
		await ctx.db.patch(args.bookmarkId, {
			label: args.label,
			labelUpdatedAt: now,
			labelDeviceId: deviceId,
			labelEdit: args.edit,
			updatedAt: now,
		});
		return { accepted: true, serverTime: now, label: args.label };
	},
});

export const deleteBookmark = mutation({
	args: {
		bookmarkId: v.id("bookmarks"),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const bookmark = await ctx.db.get(args.bookmarkId);
		if (!bookmark) {
			return;
		}
		if (bookmark.userId !== userId) {
			throw new Error("Not authorized to delete this bookmark.");
		}
		// Tombstone, not a hard delete — other devices' local copies purge on
		// their next merge instead of resurrecting the bookmark.
		await ctx.db.patch(args.bookmarkId, {
			deletedAt: Date.now(),
			updatedAt: Date.now(),
			// Without the words.
			mark: undefined,
		});
	},
});
