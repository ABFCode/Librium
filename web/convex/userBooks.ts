import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, mutation, query } from "./_generated/server";
import { countReader } from "./adminStats";
import {
	getViewerUserId,
	requireBookOwner,
	requireViewerUserId,
} from "./authHelpers";
import { fileOfBook, fileOfEdition } from "./edition";
import { cleanMark, type PlaceMark, placeMark } from "./placeMark";
import {
	cleanDeviceId,
	isRepeat,
	nextServerVersion,
	observedServerVersion,
	rejectsStaleBase,
} from "./syncVersion";

const HISTORY_LIMIT = 50;
const SAME_CHAPTER_CHECKPOINT_FRACTION = 0.1;
const SAME_CHAPTER_CHECKPOINT_INTERVAL_MS = 10 * 60 * 1000;

const deviceKindValidator = v.union(
	v.literal("phone"),
	v.literal("tablet"),
	v.literal("computer"),
	v.literal("unknown"),
);

type DeviceKind = "phone" | "tablet" | "computer" | "unknown";
type ProgressPoint = {
	sectionIndex: number;
	blockIndex: number;
	blockOffset: number;
	sectionFraction: number;
	mark?: PlaceMark;
};

// The same numbers in another edition are another place.
const isSameEdition = (a: ProgressPoint, b: ProgressPoint) =>
	a.mark?.edition === b.mark?.edition;
const samePoint = (a: ProgressPoint, b: ProgressPoint) =>
	isSameEdition(a, b) &&
	a.sectionIndex === b.sectionIndex &&
	a.blockIndex === b.blockIndex &&
	a.blockOffset === b.blockOffset &&
	a.sectionFraction === b.sectionFraction;

const fractionOf = (value: number | undefined) =>
	Number.isFinite(value) ? Math.min(1, Math.max(0, value ?? 0)) : 0;

/** The server version of a saved place. 0 when none was saved. */
const placeVersion = (
	entry: Pick<
		Doc<"userBooks">,
		"progressUpdatedAt" | "progressEditedAt" | "updatedAt"
	> | null,
) =>
	entry?.progressUpdatedAt ??
	(entry?.progressEditedAt !== undefined ? entry.updatedAt : 0);

const pointFromUserBook = (
	entry: {
		lastSectionIndex?: number;
		lastBlockIndex?: number;
		lastBlockOffset?: number;
		lastSectionFraction?: number;
		mark?: PlaceMark;
	},
	book: Pick<Doc<"books">, "sectionCount" | "contentHash" | "originalHash">,
): ProgressPoint => {
	// How many sections another file has isn't known here.
	const sectionCount =
		fileOfEdition(entry.mark?.edition) === fileOfBook(book)
			? book.sectionCount
			: undefined;
	const index = (value: number | undefined) =>
		Number.isFinite(value) ? Math.max(0, Math.floor(value ?? 0)) : 0;
	const sectionIndex = index(entry.lastSectionIndex);
	return {
		sectionIndex:
			sectionCount !== undefined && sectionCount > 0
				? Math.min(sectionIndex, sectionCount - 1)
				: sectionIndex,
		blockIndex: index(entry.lastBlockIndex),
		blockOffset: fractionOf(entry.lastBlockOffset),
		sectionFraction: fractionOf(entry.lastSectionFraction),
		mark: entry.mark,
	};
};

async function preserveProgressCheckpoint(
	ctx: MutationCtx,
	args: {
		userId: Id<"users">;
		bookId: Id<"books">;
		point: ProgressPoint;
		progressServerTime: number;
		recordedAt: number;
		deviceId?: string;
		deviceKind?: DeviceKind;
		cause: "reading" | "restore";
		largeBackwardJump?: boolean;
		nextPoint?: ProgressPoint;
		force?: boolean;
	},
) {
	if (args.progressServerTime <= 0) {
		return null;
	}
	const latest = await ctx.db
		.query("progressHistory")
		.withIndex("by_user_book_recorded", (q) =>
			q.eq("userId", args.userId).eq("bookId", args.bookId),
		)
		.order("desc")
		.first();
	if (
		latest &&
		samePoint(args.point, {
			sectionIndex: latest.sectionIndex,
			blockIndex: latest.blockIndex ?? 0,
			blockOffset: latest.blockOffset ?? 0,
			sectionFraction: latest.sectionFraction ?? 0,
			mark: latest.mark,
		})
	) {
		return latest._id;
	}

	if (!args.force) {
		const changedChapter =
			args.nextPoint !== undefined &&
			(!isSameEdition(args.nextPoint, args.point) ||
				args.nextPoint.sectionIndex !== args.point.sectionIndex);
		if (!changedChapter) {
			const lastFraction =
				latest?.sectionIndex === args.point.sectionIndex
					? (latest.sectionFraction ?? 0)
					: 0;
			const farEnough =
				Math.abs(args.point.sectionFraction - lastFraction) >=
				SAME_CHAPTER_CHECKPOINT_FRACTION;
			const oldEnough =
				args.recordedAt - (latest?.recordedAt ?? args.progressServerTime) >=
				SAME_CHAPTER_CHECKPOINT_INTERVAL_MS;
			if (!farEnough && !oldEnough) {
				return null;
			}
		}
	}

	const id = await ctx.db.insert("progressHistory", {
		userId: args.userId,
		bookId: args.bookId,
		sectionIndex: args.point.sectionIndex,
		blockIndex: args.point.blockIndex,
		blockOffset: args.point.blockOffset,
		sectionFraction: args.point.sectionFraction,
		mark: args.point.mark,
		progressServerTime: args.progressServerTime,
		recordedAt: args.recordedAt,
		deviceId: cleanDeviceId(args.deviceId),
		deviceKind: args.deviceKind,
		cause: args.cause,
		largeBackwardJump: args.largeBackwardJump || undefined,
	});
	const retained = await ctx.db
		.query("progressHistory")
		.withIndex("by_user_book_recorded", (q) =>
			q.eq("userId", args.userId).eq("bookId", args.bookId),
		)
		.order("desc")
		.take(HISTORY_LIMIT + 1);
	for (const old of retained.slice(HISTORY_LIMIT)) {
		await ctx.db.delete(old._id);
	}
	return id;
}

export const upsertUserBook = mutation({
	args: {
		bookId: v.id("books"),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		await requireBookOwner(ctx, args.bookId);
		const existing = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();

		const now = nextServerVersion(existing?.updatedAt ?? 0);
		if (existing) {
			// Opening a book is reading activity → bump Recent recency.
			await ctx.db.patch(existing._id, {
				updatedAt: now,
				lastActivityAt: now,
			});
			return existing._id;
		}

		return await ctx.db.insert("userBooks", {
			userId,
			bookId: args.bookId,
			lastSectionIndex: 0,
			updatedAt: now,
			lastActivityAt: now,
		});
	},
});

export const getUserBook = query({
	args: {
		bookId: v.id("books"),
		// Not from a Librium before places had editions.
		knowsEditions: v.optional(v.literal(true)),
	},
	handler: async (ctx, args) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return null;
		}
		// Graceful when the book was deleted (possibly from another device) —
		// a live reader subscription must not explode into an error page.
		const book = await ctx.db.get(args.bookId);
		if (!book || book.ownerId !== userId) {
			return null;
		}
		const entry = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();
		if (entry && !args.knowsEditions && fileOfBook(book) !== "") {
			// It has the text of the first file, and would take these numbers for that.
			// Without a version it stays where it is.
			return {
				...entry,
				progressUpdatedAt: undefined,
				progressEditedAt: undefined,
			};
		}
		return entry;
	},
});

export const updateProgress = mutation({
	args: {
		bookId: v.id("books"),
		lastSectionIndex: v.optional(v.number()),
		lastBlockIndex: v.optional(v.number()),
		lastBlockOffset: v.optional(v.number()),
		lastSectionFraction: v.optional(v.number()),
		lastBookFraction: v.optional(v.number()),
		mark: v.optional(placeMark),
		// Without words it is then of the first file, read by an older Librium on a
		// device that has no text of the book any more.
		knowsEditions: v.optional(v.literal(true)),
		// Last server version this device actually merged before editing.
		baseServerTime: v.optional(v.number()),
		deviceId: v.optional(v.string()),
		deviceKind: v.optional(deviceKindValidator),
		edit: v.optional(v.number()),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const { book } = await requireBookOwner(ctx, args.bookId);
		const existing = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();

		const currentServerTime = placeVersion(existing);
		// Optimistic concurrency: a stale offline write must not overwrite a
		// server value it never observed — unless this same device authored the
		// current value, in which case the "stale" base is just this device's
		// own lost acknowledgement (see rejectsStaleBase). Wall clocks are
		// irrelevant either way.
		const versions = {
			baseServerTime: args.baseServerTime,
			currentServerTime,
			currentWriterDeviceId: existing?.progressDeviceId,
			requestDeviceId: cleanDeviceId(args.deviceId),
			currentEdit: existing?.progressEdit,
			edit: args.edit,
		};
		const isKnown = isRepeat(versions);
		if (!args.mark && !args.knowsEditions && fileOfBook(book) !== "") {
			// From a Librium that knows of no editions. Whether it has the book as it was
			// or as it is now can't be told. An error, so that it keeps the place and the
			// next version can send it with its words.
			throw new Error("Please reload Librium to save your place.");
		}
		if (existing && (isKnown || rejectsStaleBase(versions))) {
			return {
				id: existing._id,
				accepted: isKnown,
				serverTime: currentServerTime,
				lastSectionIndex: existing.lastSectionIndex ?? 0,
				lastBlockIndex: existing.lastBlockIndex,
				lastBlockOffset: existing.lastBlockOffset,
				lastSectionFraction: existing.lastSectionFraction,
				lastBookFraction: existing.lastBookFraction,
				mark: existing.mark,
			};
		}
		const mark = cleanMark(args.mark);
		const requestedPoint = pointFromUserBook(
			{
				lastSectionIndex:
					args.lastSectionIndex ?? existing?.lastSectionIndex ?? 0,
				lastBlockIndex: args.lastBlockIndex ?? existing?.lastBlockIndex ?? 0,
				lastBlockOffset: args.lastBlockOffset ?? existing?.lastBlockOffset ?? 0,
				lastSectionFraction:
					args.lastSectionFraction ?? existing?.lastSectionFraction ?? 0,
				mark,
			},
			book,
		);
		if (existing && currentServerTime > 0) {
			const currentPoint = pointFromUserBook(existing, book);
			if (samePoint(currentPoint, requestedPoint)) {
				if (mark && !existing.mark) {
					await ctx.db.patch(existing._id, { mark });
				}
				return {
					id: existing._id,
					accepted: true,
					serverTime: currentServerTime,
					lastSectionIndex: currentPoint.sectionIndex,
					lastBlockIndex: currentPoint.blockIndex,
					lastBlockOffset: currentPoint.blockOffset,
					lastSectionFraction: currentPoint.sectionFraction,
					lastBookFraction: existing.lastBookFraction,
					mark: mark ?? existing.mark,
				};
			}
		}

		const now = nextServerVersion(
			Math.max(currentServerTime, existing?.updatedAt ?? 0),
		);
		const patch = {
			lastSectionIndex: requestedPoint.sectionIndex,
			lastBlockIndex: requestedPoint.blockIndex,
			lastBlockOffset: requestedPoint.blockOffset,
			lastSectionFraction: requestedPoint.sectionFraction,
			// Cleared when it isn't known: the one before belongs to another place.
			lastBookFraction:
				args.lastBookFraction === undefined
					? undefined
					: fractionOf(args.lastBookFraction),
			// The same.
			mark,
			updatedAt: now,
			// Reading is activity → drives Recent recency.
			lastActivityAt: now,
			progressUpdatedAt: now,
			progressDeviceId: cleanDeviceId(args.deviceId),
			progressDeviceKind: args.deviceKind,
			progressEdit: args.edit,
		};

		await countReader(ctx, userId);
		if (existing) {
			const previousPoint = pointFromUserBook(existing, book);
			const nextPoint = requestedPoint;
			if (!samePoint(previousPoint, nextPoint)) {
				await preserveProgressCheckpoint(ctx, {
					userId,
					bookId: args.bookId,
					point: previousPoint,
					progressServerTime: currentServerTime,
					recordedAt: now,
					deviceId: existing.progressDeviceId,
					deviceKind: existing.progressDeviceKind,
					cause: "reading",
					largeBackwardJump:
						isSameEdition(previousPoint, nextPoint) &&
						previousPoint.sectionIndex - nextPoint.sectionIndex >= 2,
					nextPoint,
				});
			}
			await ctx.db.patch(existing._id, patch);
			return {
				id: existing._id,
				accepted: true,
				serverTime: now,
				lastSectionIndex: patch.lastSectionIndex,
				lastBlockIndex: patch.lastBlockIndex,
				lastBlockOffset: patch.lastBlockOffset,
				lastSectionFraction: patch.lastSectionFraction,
				lastBookFraction: patch.lastBookFraction,
				mark,
			};
		}

		const id = await ctx.db.insert("userBooks", {
			userId,
			bookId: args.bookId,
			...patch,
		});
		return {
			id,
			accepted: true,
			serverTime: now,
			lastSectionIndex: patch.lastSectionIndex,
			lastBlockIndex: patch.lastBlockIndex,
			lastBlockOffset: patch.lastBlockOffset,
			lastSectionFraction: patch.lastSectionFraction,
			lastBookFraction: patch.lastBookFraction,
			mark,
		};
	},
});

/**
 * The same place in other words: counted in the file that the book has now. Not a new
 * version of it, nor reading, so nothing that another device has yet to send is
 * turned away by it.
 */
export const restatePlace = mutation({
	args: {
		bookId: v.id("books"),
		lastSectionIndex: v.number(),
		lastBlockIndex: v.number(),
		lastBlockOffset: v.number(),
		lastSectionFraction: v.number(),
		lastBookFraction: v.optional(v.number()),
		mark: placeMark,
		// The version of the place that this is another way to say.
		serverTime: v.number(),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const { book } = await requireBookOwner(ctx, args.bookId);
		const existing = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();
		const mark = cleanMark(args.mark);
		const file = fileOfBook(book);
		if (
			!existing ||
			placeVersion(existing) !== args.serverTime ||
			fileOfEdition(mark?.edition) !== file ||
			fileOfEdition(existing.mark?.edition) === file
		) {
			return;
		}
		const point = pointFromUserBook({ ...args, mark }, book);
		await ctx.db.patch(existing._id, {
			lastSectionIndex: point.sectionIndex,
			lastBlockIndex: point.blockIndex,
			lastBlockOffset: point.blockOffset,
			lastSectionFraction: point.sectionFraction,
			lastBookFraction:
				args.lastBookFraction === undefined
					? undefined
					: fractionOf(args.lastBookFraction),
			mark,
		});
	},
});

const MOST_AT_ONCE = 500;

/**
 * The words for places from before they were saved with them, while there is still a
 * device with the text that they count in. Only where there are none.
 */
export const describePlaces = mutation({
	args: {
		bookId: v.id("books"),
		// Of the current place, if that has none.
		current: v.optional(v.object({ serverTime: v.number(), mark: placeMark })),
		history: v.array(
			v.object({ id: v.id("progressHistory"), mark: placeMark }),
		),
		bookmarks: v.array(v.object({ id: v.id("bookmarks"), mark: placeMark })),
	},
	handler: async (ctx, { bookId, current, history, bookmarks }) => {
		const userId = await requireViewerUserId(ctx);
		await requireBookOwner(ctx, bookId);
		if (history.length + bookmarks.length > MOST_AT_ONCE) {
			throw new Error("Too many places at once.");
		}
		if (current) {
			const entry = await ctx.db
				.query("userBooks")
				.withIndex("by_user_book", (q) =>
					q.eq("userId", userId).eq("bookId", bookId),
				)
				.first();
			if (entry && !entry.mark && placeVersion(entry) === current.serverTime) {
				await ctx.db.patch(entry._id, { mark: cleanMark(current.mark) });
			}
		}
		for (const { id, mark } of [...history, ...bookmarks]) {
			const row = await ctx.db.get(id);
			if (
				row?.userId === userId &&
				row.bookId === bookId &&
				!row.mark &&
				!("deletedAt" in row && row.deletedAt)
			) {
				await ctx.db.patch(id, { mark: cleanMark(mark) });
			}
		}
	},
});

/**
 * How much of the text comes before a place that was saved without it, because the
 * device was still counting. Only for that place: not a new version of it, nor
 * reading.
 */
export const setBookFraction = mutation({
	args: {
		bookId: v.id("books"),
		lastBookFraction: v.number(),
		// The version of the place that it was worked out for.
		serverTime: v.number(),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		await requireBookOwner(ctx, args.bookId);
		const existing = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();
		if (
			existing &&
			existing.lastBookFraction === undefined &&
			placeVersion(existing) === args.serverTime
		) {
			await ctx.db.patch(existing._id, {
				lastBookFraction: fractionOf(args.lastBookFraction),
			});
		}
	},
});

export const listProgressHistory = query({
	args: {
		bookId: v.id("books"),
		// Not from a Librium before places had editions.
		knowsEditions: v.optional(v.literal(true)),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const { book } = await requireBookOwner(ctx, args.bookId);
		if (!args.knowsEditions && fileOfBook(book) !== "") {
			// It would go back to numbers that don't belong to the text that it has.
			return { current: null, history: [] };
		}
		const current = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();
		const history = await ctx.db
			.query("progressHistory")
			.withIndex("by_user_book_recorded", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.order("desc")
			.take(HISTORY_LIMIT);
		const currentServerTime = placeVersion(current);
		return {
			current:
				current && currentServerTime > 0
					? {
							sectionIndex: current.lastSectionIndex ?? 0,
							blockIndex: current.lastBlockIndex ?? 0,
							blockOffset: current.lastBlockOffset ?? 0,
							sectionFraction: current.lastSectionFraction ?? 0,
							mark: current.mark,
							serverTime: currentServerTime,
							deviceId: current.progressDeviceId,
							deviceKind: current.progressDeviceKind,
						}
					: null,
			history,
		};
	},
});

export const restoreProgress = mutation({
	args: {
		bookId: v.id("books"),
		historyId: v.id("progressHistory"),
		baseServerTime: v.number(),
		deviceId: v.optional(v.string()),
		deviceKind: v.optional(deviceKindValidator),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		const { book } = await requireBookOwner(ctx, args.bookId);
		const checkpoint = await ctx.db.get(args.historyId);
		if (
			!checkpoint ||
			checkpoint.userId !== userId ||
			checkpoint.bookId !== args.bookId
		) {
			throw new Error("Reading-history checkpoint not found.");
		}
		if (
			fileOfEdition(checkpoint.mark?.edition) === fileOfBook(book) &&
			book.sectionCount !== undefined &&
			checkpoint.sectionIndex >= book.sectionCount
		) {
			throw new Error("That chapter no longer exists in this edition.");
		}
		const existing = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();
		if (!existing) {
			throw new Error("No current reading position exists.");
		}
		const currentServerTime = placeVersion(existing);
		if (observedServerVersion(args.baseServerTime) < currentServerTime) {
			return {
				accepted: false,
				changed: false,
				serverTime: currentServerTime,
				lastSectionIndex: existing.lastSectionIndex ?? 0,
				lastBlockIndex: existing.lastBlockIndex,
				lastBlockOffset: existing.lastBlockOffset,
				lastSectionFraction: existing.lastSectionFraction,
				mark: existing.mark,
			};
		}
		const currentPoint = pointFromUserBook(existing, book);
		const restoredPoint = pointFromUserBook(
			{
				lastSectionIndex: checkpoint.sectionIndex,
				lastBlockIndex: checkpoint.blockIndex,
				lastBlockOffset: checkpoint.blockOffset,
				lastSectionFraction: checkpoint.sectionFraction,
				mark: checkpoint.mark,
			},
			book,
		);
		if (samePoint(currentPoint, restoredPoint)) {
			return {
				accepted: true,
				changed: false,
				serverTime: currentServerTime,
				lastSectionIndex: currentPoint.sectionIndex,
				lastBlockIndex: currentPoint.blockIndex,
				lastBlockOffset: currentPoint.blockOffset,
				lastSectionFraction: currentPoint.sectionFraction,
				mark: currentPoint.mark,
			};
		}

		const now = nextServerVersion(
			Math.max(currentServerTime, existing.updatedAt),
		);
		await preserveProgressCheckpoint(ctx, {
			userId,
			bookId: args.bookId,
			point: currentPoint,
			progressServerTime: currentServerTime,
			recordedAt: now,
			deviceId: existing.progressDeviceId,
			deviceKind: existing.progressDeviceKind,
			cause: "restore",
			largeBackwardJump:
				isSameEdition(currentPoint, restoredPoint) &&
				currentPoint.sectionIndex - restoredPoint.sectionIndex >= 2,
			force: true,
		});
		await ctx.db.patch(existing._id, {
			lastSectionIndex: restoredPoint.sectionIndex,
			lastBlockIndex: restoredPoint.blockIndex,
			lastBlockOffset: restoredPoint.blockOffset,
			lastSectionFraction: restoredPoint.sectionFraction,
			mark: restoredPoint.mark,
			lastBookFraction: undefined,
			updatedAt: now,
			lastActivityAt: now,
			progressUpdatedAt: now,
			progressDeviceId: cleanDeviceId(args.deviceId),
			progressDeviceKind: args.deviceKind,
			// Not one of its own places, so none of its edits are older.
			progressEdit: undefined,
		});
		return {
			accepted: true,
			changed: true,
			serverTime: now,
			lastSectionIndex: restoredPoint.sectionIndex,
			lastBlockIndex: restoredPoint.blockIndex,
			lastBlockOffset: restoredPoint.blockOffset,
			lastSectionFraction: restoredPoint.sectionFraction,
			mark: restoredPoint.mark,
		};
	},
});

export const updateStatus = mutation({
	args: {
		bookId: v.id("books"),
		// null clears the explicit status → the client derives one from progress.
		status: v.union(
			v.literal("reading"),
			v.literal("finished"),
			v.literal("want"),
			v.literal("abandoned"),
			v.null(),
		),
		// Status has its own server version so progress activity cannot make an
		// otherwise-current offline status change stale.
		baseServerTime: v.optional(v.number()),
		deviceId: v.optional(v.string()),
		edit: v.optional(v.number()),
	},
	handler: async (ctx, args) => {
		const userId = await requireViewerUserId(ctx);
		await requireBookOwner(ctx, args.bookId);
		const existing = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) =>
				q.eq("userId", userId).eq("bookId", args.bookId),
			)
			.first();

		const currentServerTime =
			existing?.statusUpdatedAt ??
			(existing?.statusEditedAt !== undefined ? existing.updatedAt : 0);
		const versions = {
			baseServerTime: args.baseServerTime,
			currentServerTime,
			currentWriterDeviceId: existing?.statusDeviceId,
			requestDeviceId: cleanDeviceId(args.deviceId),
			currentEdit: existing?.statusEdit,
			edit: args.edit,
		};
		if (existing && isRepeat(versions)) {
			return {
				id: existing._id,
				accepted: true,
				serverTime: currentServerTime,
				status: existing.status ?? null,
			};
		}
		// Reject a write based on older server state authored by another device
		// (same-device staleness is a lost acknowledgement — accepted; see
		// rejectsStaleBase). Bump updatedAt so the subscription re-emits and
		// the losing device promptly re-adopts.
		if (existing && rejectsStaleBase(versions)) {
			await ctx.db.patch(existing._id, {
				updatedAt: nextServerVersion(existing.updatedAt),
			});
			return {
				id: existing._id,
				accepted: false,
				serverTime: currentServerTime,
				status: existing.status ?? null,
			};
		}

		const now = nextServerVersion(
			Math.max(currentServerTime, existing?.updatedAt ?? 0),
		);
		// Note: no lastActivityAt here — marking a status is organizing, not
		// reading, so it must not reorder the Recent shelf. A never-opened book
		// marked from the shelf is inserted with lastActivityAt absent, so it
		// sorts last in Recent (behind everything actually read).
		const patch = {
			status: args.status ?? undefined,
			statusUpdatedAt: now,
			statusDeviceId: cleanDeviceId(args.deviceId),
			statusEdit: args.edit,
			updatedAt: now,
		};

		if (existing) {
			await ctx.db.patch(existing._id, patch);
			return {
				id: existing._id,
				accepted: true,
				serverTime: now,
				status: args.status,
			};
		}

		const id = await ctx.db.insert("userBooks", {
			userId,
			bookId: args.bookId,
			lastSectionIndex: 0,
			...patch,
		});
		return { id, accepted: true, serverTime: now, status: args.status };
	},
});

export const listRecentByUser = query({
	args: {
		limit: v.optional(v.number()),
	},
	handler: async (ctx, args) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return [];
		}
		const limit = args.limit ?? 8;
		// Recency = reading activity, not the sync clock. Rows with no activity
		// yet (status-only, never opened) have lastActivityAt undefined, which
		// Convex orders before all values → last under desc, i.e. behind every
		// book actually read.
		const entries = await ctx.db
			.query("userBooks")
			.withIndex("by_user_activity", (q) => q.eq("userId", userId))
			.order("desc")
			.take(limit);

		const results = [];
		for (const entry of entries) {
			const book = await ctx.db.get(entry.bookId);
			if (book && book.ownerId === userId) {
				results.push({
					entryId: entry._id,
					book,
					updatedAt: entry.updatedAt,
				});
			}
		}
		return results;
	},
});

export const listByUser = query({
	args: {},
	handler: async (ctx) => {
		const userId = await getViewerUserId(ctx);
		if (!userId) {
			return [];
		}
		const entries = await ctx.db
			.query("userBooks")
			.withIndex("by_user_book", (q) => q.eq("userId", userId))
			.collect();

		const results = [];
		for (const entry of entries) {
			const book = await ctx.db.get(entry.bookId);
			if (!book || book.ownerId !== userId) {
				continue;
			}
			const totalSections = book.sectionCount ?? 0;
			const lastIndex = entry.lastSectionIndex ?? 0;
			// For places without lastBookFraction, and for web clients from before it:
			// completed chapters plus the fraction of the current one.
			const isOfThisFile =
				fileOfEdition(entry.mark?.edition) === fileOfBook(book);
			const progress = !isOfThisFile
				? (entry.mark?.progress ?? 0)
				: totalSections > 0
					? Math.min(
							(lastIndex + (entry.lastSectionFraction ?? 0)) / totalSections,
							1,
						)
					: 0;
			results.push({
				bookId: entry.bookId,
				lastSectionTitle: null,
				lastSectionIndex: lastIndex,
				lastSectionFraction: entry.lastSectionFraction,
				lastBookFraction: entry.lastBookFraction,
				edition: entry.mark?.edition,
				placeUpdatedAt: placeVersion(entry),
				placeDeviceId: entry.progressDeviceId,
				totalSections,
				progress,
				status: entry.status ?? null,
				statusUpdatedAt:
					entry.statusUpdatedAt ??
					(entry.statusEditedAt !== undefined ? entry.updatedAt : 0),
				updatedAt: entry.updatedAt,
				// Reading only. updatedAt also moves when a status is set.
				lastReadAt: entry.lastActivityAt ?? null,
			});
		}
		return results;
	},
});
