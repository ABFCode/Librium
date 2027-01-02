import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { highlightColor } from "./highlightColor";
import { placeMark } from "./placeMark";

// Blobs live in Cloudflare R2 (raw EPUB + cover only — ROADMAP Phase 5).
// Parsed content is derived data: devices re-parse the EPUB locally, so there
// are no section/asset tables server-side. Convex holds auth, book metadata,
// and the tiny sync plane (progress, bookmarks).

const users = defineTable({
	authProvider: v.string(),
	externalId: v.string(),
	email: v.optional(v.string()),
	name: v.optional(v.string()),
	createdAt: v.number(),
}).index("by_external_id", ["authProvider", "externalId"]);

const books = defineTable({
	ownerId: v.id("users"),
	title: v.string(),
	author: v.optional(v.string()),
	language: v.optional(v.string()),
	publisher: v.optional(v.string()),
	publishedAt: v.optional(v.string()),
	series: v.optional(v.string()),
	seriesIndex: v.optional(v.string()),
	subjects: v.optional(v.array(v.string())),
	description: v.optional(v.string()),
	// Linked source page (e.g. a NovelUpdates series URL) — set by the user,
	// used for "Open source page" and page-based metadata fetch.
	sourceUrl: v.optional(v.string()),
	identifiers: v.optional(
		v.array(
			v.object({
				id: v.string(),
				scheme: v.string(),
				value: v.string(),
				type: v.string(),
			}),
		),
	),
	sectionCount: v.optional(v.number()),
	// R2 object keys. epubKey is the master copy (device seeding + download);
	// set by attachFiles once the client upload completes.
	epubKey: v.optional(v.string()),
	coverKey: v.optional(v.string()),
	// Bumped whenever coverKey is (re)attached — the R2 key never changes on
	// replacement, so this is how other devices detect a stale local cover.
	coverUpdatedAt: v.optional(v.number()),
	fileName: v.optional(v.string()),
	fileSize: v.optional(v.number()),
	// SHA-256 of the final EPUB bytes. Per-owner idempotency key for imports.
	contentHash: v.optional(v.string()),
	// That of the file it was added with, once a newer one has taken its place.
	// Places that don't say their edition count in that. See edition.ts.
	originalHash: v.optional(v.string()),
	createdAt: v.number(),
	updatedAt: v.number(),
})
	.index("by_owner", ["ownerId", "updatedAt"])
	.index("by_owner_hash", ["ownerId", "contentHash"])
	// Books whose file isn't in the cloud have no epubKey.
	.index("by_owner_key", ["ownerId", "epubKey", "createdAt"])
	.index("by_key", ["epubKey", "createdAt"]);

const userBooks = defineTable({
	userId: v.id("users"),
	bookId: v.id("books"),
	lastSectionIndex: v.number(),
	lastBlockIndex: v.optional(v.number()),
	// Fraction (0–1) within the anchor block (layout-independent).
	lastBlockOffset: v.optional(v.number()),
	// Fraction (0–1) through the whole section — lets percent displays count
	// partial chapters (completed + fraction) instead of whole chapters only.
	lastSectionFraction: v.optional(v.number()),
	// How much of the whole text that is, by the length of its chapters. Only a
	// device that has the book knows, so it comes with the place, or not at all.
	lastBookFraction: v.optional(v.number()),
	// What the numbers count in, and the words there.
	mark: v.optional(placeMark),
	updatedAt: v.number(),
	// Server time of the last *reading* activity (open or progress) — drives the
	// "Recent" shelf sort. Deliberately separate from updatedAt: status edits
	// bump updatedAt (the sync clock the status merge orders on) but must NOT
	// reorder Recent, so recency reads from this field instead.
	lastActivityAt: v.optional(v.number()),
	// Legacy client-clock fields retained for existing rows during the rolling
	// migration. New clients never compare or write them.
	progressEditedAt: v.optional(v.number()),
	// Server-issued version for progress only. Offline writes carry the last
	// version they observed; a write based on older state is rejected.
	progressUpdatedAt: v.optional(v.number()),
	// Coarse, privacy-friendly origin of the current reading position. The
	// opaque installation id distinguishes two devices of the same kind without
	// collecting a user-entered device name or hardware fingerprint.
	progressDeviceId: v.optional(v.string()),
	// That device's own count of its changes, see isRepeat in syncVersion.ts.
	progressEdit: v.optional(v.number()),
	progressDeviceKind: v.optional(
		v.union(
			v.literal("phone"),
			v.literal("tablet"),
			v.literal("computer"),
			v.literal("unknown"),
		),
	),
	// Explicit reading status; absent = derived from progress on the client.
	// Own LWW clock, disjoint from progressEditedAt — status and progress are
	// edited independently and must never clobber each other.
	status: v.optional(
		v.union(
			v.literal("reading"),
			v.literal("finished"),
			v.literal("want"),
			v.literal("abandoned"),
		),
	),
	statusEditedAt: v.optional(v.number()),
	// Server-issued version for explicit status only (independent of progress).
	statusUpdatedAt: v.optional(v.number()),
	// Installation id that authored the current status — powers the same-device
	// stale-base acceptance rule (see syncVersion.rejectsStaleBase).
	statusDeviceId: v.optional(v.string()),
	statusEdit: v.optional(v.number()),
})
	.index("by_user_book", ["userId", "bookId"])
	.index("by_user_updated", ["userId", "updatedAt"])
	.index("by_user_activity", ["userId", "lastActivityAt"])
	.index("by_user_progress", ["userId", "progressUpdatedAt"])
	.index("by_book", ["bookId"]);

// Append-only recovery checkpoints for accepted reading positions. These are
// deliberately separate from userBooks: restoring a checkpoint creates a new
// current progress version and first snapshots the displaced current value.
// Rewinding the sync clock itself would let stale devices overwrite the
// restore, so history is data, never a rollback of server causality.
const progressHistory = defineTable({
	userId: v.id("users"),
	bookId: v.id("books"),
	sectionIndex: v.number(),
	blockIndex: v.optional(v.number()),
	blockOffset: v.optional(v.number()),
	sectionFraction: v.optional(v.number()),
	mark: v.optional(placeMark),
	progressServerTime: v.number(),
	recordedAt: v.number(),
	deviceId: v.optional(v.string()),
	deviceKind: v.optional(
		v.union(
			v.literal("phone"),
			v.literal("tablet"),
			v.literal("computer"),
			v.literal("unknown"),
		),
	),
	cause: v.union(v.literal("reading"), v.literal("restore")),
	largeBackwardJump: v.optional(v.boolean()),
})
	.index("by_user_book_recorded", ["userId", "bookId", "recordedAt"])
	.index("by_book", ["bookId"]);

const userSettings = defineTable({
	userId: v.id("users"),
	fontScale: v.number(),
	lineHeight: v.number(),
	contentWidth: v.number(),
	theme: v.string(),
	// Reading font: "serif", "sans" or "clear". Optional for pre-existing rows.
	fontFamily: v.optional(v.string()),
	// "spaced" or "indented".
	paragraphs: v.optional(v.string()),
	fontScaleUpdatedAt: v.optional(v.number()),
	lineHeightUpdatedAt: v.optional(v.number()),
	contentWidthUpdatedAt: v.optional(v.number()),
	themeUpdatedAt: v.optional(v.number()),
	fontFamilyUpdatedAt: v.optional(v.number()),
	paragraphsUpdatedAt: v.optional(v.number()),
	// Installation id that authored each field's current value — powers the
	// same-device stale-base acceptance rule (syncVersion.rejectsStaleBase).
	fieldDeviceIds: v.optional(
		v.object({
			fontScale: v.optional(v.string()),
			lineHeight: v.optional(v.string()),
			contentWidth: v.optional(v.string()),
			theme: v.optional(v.string()),
			fontFamily: v.optional(v.string()),
			paragraphs: v.optional(v.string()),
		}),
	),
	fieldEdits: v.optional(
		v.object({
			fontScale: v.optional(v.number()),
			lineHeight: v.optional(v.number()),
			contentWidth: v.optional(v.number()),
			theme: v.optional(v.number()),
			fontFamily: v.optional(v.number()),
			paragraphs: v.optional(v.number()),
		}),
	),
	updatedAt: v.number(),
}).index("by_user", ["userId"]);

// Words that were marked in a book, and notes to them. See src/lib/highlights.ts.
const highlights = defineTable({
	userId: v.id("users"),
	bookId: v.id("books"),
	// Client-generated: a retried push changes one row.
	clientKey: v.string(),
	// The place, counted in the book's own words, and those words. By them it is
	// found again when a newer parser cuts the book otherwise.
	sectionIndex: v.number(),
	fromBlock: v.number(),
	fromOffset: v.number(),
	toBlock: v.number(),
	toOffset: v.number(),
	text: v.string(),
	// Some of what stands before and after them.
	before: v.optional(v.string()),
	after: v.optional(v.string()),
	// The rest of what placeMark.ts has for other places.
	edition: v.optional(v.string()),
	progress: v.optional(v.number()),
	chapter: v.optional(v.string()),
	color: highlightColor,
	note: v.optional(v.string()),
	// The version in which the note was changed last.
	noteUpdatedAt: v.optional(v.number()),
	createdAt: v.number(),
	// Server-issued version of all of it, and who wrote it.
	updatedAt: v.number(),
	deviceId: v.optional(v.string()),
	edit: v.optional(v.number()),
	// Tombstone, without the words.
	deletedAt: v.optional(v.number()),
})
	.index("by_user_key", ["userId", "clientKey"])
	.index("by_user_book", ["userId", "bookId"])
	.index("by_book", ["bookId"]);

// Corrections to how a book's text is shown, such as another name for someone in
// a translated novel. The text itself never comes here. See src/lib/textRules.ts.
const textRules = defineTable({
	userId: v.id("users"),
	// Client-generated: a retried push changes one row.
	clientKey: v.string(),
	// Where it was made, and the series it holds in as well.
	bookId: v.id("books"),
	series: v.optional(v.string()),
	find: v.string(),
	replace: v.string(),
	isLine: v.boolean(),
	isOff: v.optional(v.boolean()),
	createdAt: v.number(),
	// Server-issued version of all of it, and who wrote it.
	updatedAt: v.number(),
	deviceId: v.optional(v.string()),
	edit: v.optional(v.number()),
	// Tombstone, without the words.
	deletedAt: v.optional(v.number()),
})
	.index("by_user_key", ["userId", "clientKey"])
	.index("by_book", ["bookId"]);

// User-named book groups (many-to-many via collectionBooks). Same offline
// sync plane as bookmarks: client-generated clientKey for idempotent offline
// creates, deletedAt tombstones so deletes propagate across devices.
const collections = defineTable({
	userId: v.id("users"),
	name: v.string(),
	clientKey: v.string(),
	createdAt: v.number(),
	// Immutable server version assigned when the collection was first created.
	// An idempotent create retry returns this base, not a later rename version.
	createdServerTime: v.optional(v.number()),
	updatedAt: v.number(),
	deletedAt: v.optional(v.number()),
	// Legacy device edit marker retained for old rows; never used for conflicts.
	nameEditedAt: v.optional(v.number()),
	// Server-issued version for collection names. nameEditedAt is legacy.
	nameUpdatedAt: v.optional(v.number()),
	// Installation id that authored the current name — powers the same-device
	// stale-base acceptance rule (syncVersion.rejectsStaleBase).
	nameDeviceId: v.optional(v.string()),
	nameEdit: v.optional(v.number()),
})
	.index("by_user", ["userId", "updatedAt"])
	.index("by_deleted", ["deletedAt"]);

const collectionBooks = defineTable({
	userId: v.id("users"),
	collectionId: v.id("collections"),
	bookId: v.id("books"),
	clientKey: v.string(),
	createdAt: v.number(),
	updatedAt: v.number(),
	deletedAt: v.optional(v.number()),
	// Installation id that authored the current membership state — powers the
	// same-device stale-base acceptance rule (syncVersion.rejectsStaleBase).
	writerDeviceId: v.optional(v.string()),
	writerEdit: v.optional(v.number()),
})
	.index("by_user", ["userId", "updatedAt"])
	.index("by_collection", ["collectionId"])
	.index("by_book", ["bookId"])
	.index("by_deleted", ["deletedAt"]);

const bookmarks = defineTable({
	userId: v.id("users"),
	bookId: v.id("books"),
	sectionIndex: v.number(),
	blockIndex: v.number(),
	offset: v.number(),
	mark: v.optional(placeMark),
	label: v.optional(v.string()),
	createdAt: v.number(),
	// Sync (ROADMAP Phase 4): client-generated key for idempotent offline
	// creates; deletedAt is a tombstone so deletes propagate instead of
	// resurrecting on other devices. Tombstones remain until a future
	// acknowledgement-based compactor can prove every device observed them.
	clientKey: v.optional(v.string()),
	updatedAt: v.optional(v.number()),
	deletedAt: v.optional(v.number()),
	// Server-issued version of the label, and the installation that wrote it
	// (syncVersion.rejectsStaleBase). Absent: still the label it was made with.
	labelUpdatedAt: v.optional(v.number()),
	labelDeviceId: v.optional(v.string()),
	labelEdit: v.optional(v.number()),
})
	.index("by_user_book", ["userId", "bookId"])
	.index("by_book", ["bookId"])
	// Retained for future acknowledgement-based compaction. Age alone is never
	// sufficient: a long-offline device could otherwise resurrect a deletion.
	.index("by_deleted", ["deletedAt"]);

// Switches the admin page controls. One row at most; until it exists the
// deployment's environment decides (see authPolicy.ts).
const siteSettings = defineTable({
	signupsOpen: v.boolean(),
	// Storage limits, once set on the admin page. See quota.ts.
	limitsOn: v.optional(v.boolean()),
	freeLimitBytes: v.optional(v.number()),
	supporterLimitBytes: v.optional(v.number()),
	// Whether everyone's devices report faults. Until then only the owner's do.
	reportsFromAll: v.optional(v.boolean()),
	updatedAt: v.number(),
});

// Accounts given Supporter for free on the admin page. Keyed by the auth
// user, not the app's users row, so an invited person can have it before they
// first sign in.
const supporterGrants = defineTable({
	externalId: v.string(),
	createdAt: v.number(),
}).index("by_external_id", ["externalId"]);

export const emailKind = v.union(
	v.literal("invite"),
	v.literal("reset"),
	v.literal("verify"),
	// Sent by the site's owner to themselves, to see that email works.
	v.literal("test"),
);

export const emailOutcome = v.union(
	v.literal("queued"),
	v.literal("sent"),
	v.literal("delayed"),
	v.literal("delivered"),
	v.literal("bounced"),
	v.literal("failed"),
	v.literal("spam"),
	v.literal("unknown"),
);

// Accounts with a storage limit of their own instead of their plan's.
const accountLimits = defineTable({
	externalId: v.string(),
	bytes: v.number(),
	createdAt: v.number(),
}).index("by_external_id", ["externalId"]);

// Accounts suspended on the admin page. Same key as above.
const suspensions = defineTable({
	externalId: v.string(),
	reason: v.optional(v.string()),
	createdAt: v.number(),
}).index("by_external_id", ["externalId"]);

// Every auth email sent. What became of it is kept by the Resend component
// under emailId, and copied here before the component's copy (which holds the
// address and the whole text) is deleted a week later. See email.ts.
const accountEmails = defineTable({
	externalId: v.string(),
	kind: emailKind,
	emailId: v.string(),
	createdAt: v.number(),
	// The password link's token, until a password is chosen: that ends every
	// link sent before it, not just the one used.
	resetToken: v.optional(v.string()),
	outcome: v.optional(emailOutcome),
	reason: v.optional(v.string()),
})
	.index("by_external_id", ["externalId"])
	.index("by_outcome", ["outcome"]);

// What was done on the admin page, and who signed up. Accounts are stored by id only, so a
// deleted account leaves no address behind.
const adminLog = defineTable({
	action: v.union(
		v.literal("joined"),
		v.literal("invited"),
		v.literal("inviteResent"),
		v.literal("passwordLinkSent"),
		v.literal("confirmationSent"),
		v.literal("suspended"),
		v.literal("unsuspended"),
		v.literal("supporterGiven"),
		v.literal("supporterRemoved"),
		v.literal("signedOut"),
		v.literal("twoStepOff"),
		v.literal("deleted"),
		v.literal("reportsFromAll"),
		v.literal("reportsFromOwner"),
		v.literal("signupsOpened"),
		v.literal("signupsClosed"),
		v.literal("limitsChanged"),
		v.literal("accountLimitSet"),
		v.literal("accountLimitCleared"),
	),
	externalId: v.optional(v.string()),
	createdAt: v.number(),
})
	.index("by_external_id", ["externalId"])
	.index("by_created", ["createdAt"]);

// One row per UTC day someone read, for the admin page's chart. A plain count:
// nothing here says who read. See adminStats.ts.
const dailyStats = defineTable({
	day: v.number(),
	activeReaders: v.number(),
}).index("by_day", ["day"]);

// How much the file bucket held on a UTC day, covers and leftovers included.
// Measured by the daily sweep in maintenance.ts.
const storageDays = defineTable({
	day: v.number(),
	bytes: v.number(),
	files: v.number(),
	// The part that is covers. Absent on days measured before it was kept.
	coverBytes: v.optional(v.number()),
}).index("by_day", ["day"]);

// When each daily job last finished, so the admin page notices one that stops.
const jobRuns = defineTable({
	name: v.union(v.literal("files"), v.literal("emails"), v.literal("reports")),
	finishedAt: v.number(),
	note: v.string(),
}).index("by_name", ["name"]);

// The site owner's private notes about an account.
const accountNotes = defineTable({
	externalId: v.string(),
	text: v.string(),
	createdAt: v.number(),
}).index("by_external_id", ["externalId"]);

// Running totals per account. See usage.ts.
const accountUsage = defineTable({
	userId: v.id("users"),
	books: v.number(),
	bytes: v.number(),
	// How many of the books they still have were added on each recent day (UTC).
	addedDays: v.array(v.object({ day: v.number(), count: v.number() })),
}).index("by_user", ["userId"]);

export const problemKind = v.union(
	// An error nobody expected.
	v.literal("crash"),
	// The live connection doesn't start or stays away.
	v.literal("connection"),
	v.literal("sync"),
	// Opening, reading or adding a book.
	v.literal("book"),
	v.literal("slow"),
);

export const timingName = v.union(
	v.literal("start"),
	v.literal("connect"),
	v.literal("openBook"),
	v.literal("chapter"),
);

// Something that goes wrong on devices, once, however often it happens. See
// deviceLog.ts.
const deviceProblems = defineTable({
	// The kind and title without numbers, so that repeats find each other.
	key: v.string(),
	kind: problemKind,
	title: v.string(),
	count: v.number(),
	firstAt: v.number(),
	lastAt: v.number(),
	browsers: v.array(v.string()),
	// Installation ids, up to a limit.
	devices: v.array(v.string()),
	fixedAt: v.optional(v.number()),
})
	.index("by_key", ["key"])
	.index("by_last", ["lastAt"]);

// One time it happened. Deleted after a month, and with the account.
const deviceReports = defineTable({
	problemId: v.id("deviceProblems"),
	// The device's own id for it: a report whose answer got lost is sent again.
	reportId: v.string(),
	externalId: v.optional(v.string()),
	deviceId: v.string(),
	deviceKind: v.string(),
	browser: v.string(),
	version: v.string(),
	page: v.string(),
	detail: v.string(),
	// What was done before, and how long before (ms).
	steps: v.array(v.object({ before: v.number(), what: v.string() })),
	happenedAt: v.number(),
})
	.index("by_problem", ["problemId", "happenedAt"])
	.index("by_device", ["deviceId"])
	.index("by_external_id", ["externalId"]);

// Totals per UTC day and browser, kept for good. Nothing in them says whose.
const deviceDays = defineTable({
	day: v.number(),
	browser: v.string(),
	// "requests" counts everything that came in, for the daily limit.
	name: v.union(timingName, problemKind, v.literal("requests")),
	count: v.number(),
	// Only for times: how many fell in each range. See speed.ts.
	ranges: v.optional(v.array(v.number())),
}).index("by_day", ["day", "browser", "name"]);

export default defineSchema({
	deviceProblems,
	deviceReports,
	deviceDays,
	siteSettings,
	accountUsage,
	storageDays,
	jobRuns,
	accountNotes,
	adminLog,
	dailyStats,
	supporterGrants,
	accountLimits,
	suspensions,
	accountEmails,
	users,
	books,
	userBooks,
	progressHistory,
	userSettings,
	bookmarks,
	collections,
	highlights,
	textRules,
	collectionBooks,
});
