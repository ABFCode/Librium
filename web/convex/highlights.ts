import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { getViewerUserId, requireViewerUserId } from "./authHelpers";
import { highlightColor } from "./highlightColor";
import { cleanEdition } from "./placeMark";
import { cleanDeviceId, judge, nextServerVersion } from "./syncVersion";

// Words that were marked in a book, with a note or without. One function saves all
// of one, however it was changed, and can be sent again safely.

const LONGEST_TEXT = 6_000;
const LONGEST_NOTE = 10_000;
const MOST_IN_A_BOOK = 5_000;
const LONGEST_NAME = 200;

export const listByBook = query({
	args: {
		bookId: v.id("books"),
		// Not from a Librium before places had editions.
		knowsEditions: v.optional(v.literal(true)),
	},
	handler: async (ctx, { bookId, knowsEditions }) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return [];
		}
		// Tombstones included, so that other devices delete theirs.
		const rows = await ctx.db
			.query("highlights")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", bookId),
			)
			// Of too many the newest.
			.order("desc")
			.take(MOST_IN_A_BOOK);
		return knowsEditions
			? rows
			: rows.filter((row) => row.deletedAt || !row.edition);
	},
});

const answer = (
	accepted: boolean,
	{
		updatedAt,
		text,
		color,
		note,
		deletedAt,
	}: Pick<
		Doc<"highlights">,
		"updatedAt" | "text" | "color" | "note" | "deletedAt"
	>,
) => ({ accepted, serverTime: updatedAt, text, color, note, deletedAt });

/** null: its book is gone, and the highlight with it. */
export const save = mutation({
	args: {
		clientKey: v.string(),
		bookId: v.id("books"),
		// From and to, counted in the book's own words.
		sectionIndex: v.number(),
		fromBlock: v.number(),
		fromOffset: v.number(),
		toBlock: v.number(),
		toOffset: v.number(),
		text: v.string(),
		before: v.optional(v.string()),
		after: v.optional(v.string()),
		edition: v.optional(v.string()),
		progress: v.optional(v.number()),
		chapter: v.optional(v.string()),
		color: highlightColor,
		note: v.optional(v.string()),
		// The note was written since the last answer, not only the color changed.
		changesNote: v.optional(v.boolean()),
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
		{ baseServerTime, isDeleted, changesNote, deviceId: sentBy, ...args },
	) => {
		const userId = await requireViewerUserId(ctx);
		if (
			args.text.length > LONGEST_TEXT ||
			(args.note?.length ?? 0) > LONGEST_NOTE ||
			args.clientKey.length > 100 ||
			(args.chapter?.length ?? 0) > LONGEST_NAME
		) {
			throw new Error("Invalid highlight.");
		}
		const book = await ctx.db.get(args.bookId);
		if (!book || book.ownerId !== userId) {
			return null;
		}
		const existing = await ctx.db
			.query("highlights")
			.withIndex("by_user_key", (q) =>
				q.eq("userId", userId).eq("clientKey", args.clientKey),
			)
			.first();
		const deviceId = cleanDeviceId(sentBy);
		const gone = (now: number) => ({
			text: "",
			before: undefined,
			after: undefined,
			chapter: undefined,
			note: undefined,
			deletedAt: now,
		});
		if (!existing) {
			const now = nextServerVersion(0);
			const highlight = {
				...args,
				edition: cleanEdition(args.edition),
				noteUpdatedAt: now,
				...(isDeleted ? gone(now) : {}),
				userId,
				updatedAt: now,
				deviceId,
			};
			await ctx.db.insert("highlights", highlight);
			return answer(true, highlight);
		}
		const verdict = judge(existing, {
			baseServerTime,
			deviceId,
			edit: args.edit,
			isDeleted,
		});
		const now = nextServerVersion(existing.updatedAt);
		if (
			verdict === "refuse" &&
			existing.deletedAt === undefined &&
			changesNote &&
			args.note &&
			args.note !== existing.note
		) {
			// The color of the other device, but nothing that was written is lost. If
			// both wrote, both stay.
			const isAlone = (existing.noteUpdatedAt ?? 0) <= baseServerTime;
			const patch = {
				note: (isAlone || !existing.note
					? args.note
					: `${existing.note}\n\n${args.note}`
				).slice(0, LONGEST_NOTE),
				noteUpdatedAt: now,
				updatedAt: now,
				deviceId,
				edit: args.edit,
			};
			await ctx.db.patch(existing._id, patch);
			return answer(false, { ...existing, ...patch });
		}
		if (verdict !== "write") {
			return answer(verdict === "repeat", existing);
		}
		// The words that were marked stay the same.
		const patch = {
			color: args.color,
			note: args.note,
			noteUpdatedAt: args.note === existing.note ? existing.noteUpdatedAt : now,
			...(isDeleted ? gone(now) : {}),
			updatedAt: now,
			deviceId,
			edit: args.edit,
		};
		await ctx.db.patch(existing._id, patch);
		return answer(true, { ...existing, ...patch });
	},
});
