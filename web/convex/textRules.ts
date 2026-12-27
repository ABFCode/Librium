import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { getViewerUserId, requireViewerUserId } from "./authHelpers";
import {
	cleanDeviceId,
	isRepeat,
	nextServerVersion,
	rejectsStaleBase,
} from "./syncVersion";

// Corrections to how books are shown. One function saves all of one, however it was
// changed: made, edited, turned off or deleted. It can be sent again safely.

const LONGEST = 500;
const MOST = 3000;

export const listByUser = query({
	args: {},
	handler: async (ctx) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return [];
		}
		// Tombstones included, so that other devices delete theirs.
		return await ctx.db
			.query("textRules")
			.withIndex("by_user_key", (q) => q.eq("userId", userId))
			.take(MOST);
	},
});

const answer = (
	accepted: boolean,
	rule: Omit<Doc<"textRules">, "_id" | "_creationTime">,
) => ({
	accepted,
	serverTime: rule.updatedAt,
	bookId: rule.bookId,
	series: rule.series,
	find: rule.find,
	replace: rule.replace,
	isLine: rule.isLine,
	isOff: rule.isOff,
	deletedAt: rule.deletedAt,
});

/** null: its book is gone, and the correction with it. */
export const save = mutation({
	args: {
		clientKey: v.string(),
		bookId: v.id("books"),
		series: v.optional(v.string()),
		find: v.string(),
		replace: v.string(),
		isLine: v.boolean(),
		isOff: v.optional(v.boolean()),
		isDeleted: v.optional(v.boolean()),
		createdAt: v.number(),
		// The version this device last saw. 0: none.
		baseServerTime: v.number(),
		deviceId: v.string(),
		// That device's own count of its changes.
		edit: v.number(),
	},
	handler: async (
		ctx,
		{ baseServerTime, isDeleted, deviceId: sentBy, ...args },
	) => {
		const userId = await requireViewerUserId(ctx);
		if (
			[args.find, args.replace, args.series ?? "", args.clientKey].some(
				(text) => text.length > LONGEST,
			) ||
			(!isDeleted && !args.find.trim())
		) {
			throw new Error("Invalid correction.");
		}
		const existing = await ctx.db
			.query("textRules")
			.withIndex("by_user_key", (q) =>
				q.eq("userId", userId).eq("clientKey", args.clientKey),
			)
			.first();
		const deviceId = cleanDeviceId(sentBy);
		if (!existing) {
			const book = await ctx.db.get(args.bookId);
			// One for a series outlives the book, also if it comes too late.
			if (book ? book.ownerId !== userId : !args.series) {
				return null;
			}
			const own = await ctx.db
				.query("textRules")
				.withIndex("by_user_key", (q) => q.eq("userId", userId))
				.take(MOST);
			if (own.length >= MOST) {
				throw new Error("Too many corrections.");
			}
			const now = nextServerVersion(0);
			const rule = {
				...args,
				...(isDeleted ? { find: "", replace: "", deletedAt: now } : {}),
				userId,
				updatedAt: now,
				deviceId,
			};
			await ctx.db.insert("textRules", rule);
			return answer(true, rule);
		}
		const versions = {
			baseServerTime,
			currentServerTime: existing.updatedAt,
			currentWriterDeviceId: existing.deviceId,
			requestDeviceId: deviceId,
			currentEdit: existing.edit,
			edit: args.edit,
		};
		if (isRepeat(versions)) {
			return answer(true, existing);
		}
		if (
			// A delete always beats an edit.
			existing.deletedAt !== undefined ||
			(!isDeleted && rejectsStaleBase(versions))
		) {
			return answer(false, existing);
		}
		const now = nextServerVersion(existing.updatedAt);
		const { bookId, series, find, replace, isLine, isOff, edit } = args;
		// Meant for one book from now on, which can be another one of the series.
		if (bookId !== existing.bookId) {
			const book = await ctx.db.get(bookId);
			if (book?.ownerId !== userId) {
				return answer(false, existing);
			}
		}
		const patch = {
			...(isDeleted
				? { find: "", replace: "", deletedAt: now }
				: { bookId, series, find, replace, isLine, isOff }),
			updatedAt: now,
			deviceId,
			edit,
		};
		await ctx.db.patch(existing._id, patch);
		return answer(true, { ...existing, ...patch });
	},
});
