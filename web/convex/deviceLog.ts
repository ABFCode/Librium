import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import {
	httpAction,
	internalMutation,
	internalQuery,
	type MutationCtx,
	type QueryCtx,
} from "./_generated/server";
import { finishJob } from "./adminStats";
import { createAuth } from "./auth";
import { adminEmail } from "./authPolicy";
import { describeDevice } from "./deviceName";
import { problemKind, timingName } from "./schema";
import { addCounts, RANGES, rangeOf } from "./speed";

// Faults and slow moments on people's devices, for the Errors tab of the admin
// page. The other end is src/lib/deviceLog.ts, which takes out titles, text and
// addresses before anything is sent. Plain requests, because Convex's live
// connection is one of the things that fail.
//
// Anyone can call this address, so sizes and numbers are limited, and whose
// report it is comes from the session, never from the report.

export type ProblemKind = Infer<typeof problemKind>;
export type TimingName = Infer<typeof timingName>;

const problemFields = {
	id: v.string(),
	kind: problemKind,
	title: v.string(),
	detail: v.string(),
	page: v.string(),
	// How long before it was sent, in ms.
	ago: v.number(),
	steps: v.array(v.object({ before: v.number(), what: v.string() })),
};
const reportFields = {
	deviceId: v.string(),
	deviceKind: v.string(),
	version: v.string(),
	problems: v.array(v.object(problemFields)),
	timings: v.array(v.object({ name: timingName, ms: v.number() })),
};
const report = v.object(reportFields);
export type DeviceReport = Infer<typeof report> & {
	// Whose library was open, to notice a report from before someone else
	// signed in on the same device.
	user: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;
const MAX_BODY = 60_000;
const MAX_PROBLEMS = 5;
const MAX_TIMINGS = 60;
const MAX_STEPS = 20;
const MAX_PER_DEVICE_AND_HOUR = 30;
// At most about 40 MB a day, should someone try to fill the database.
const MAX_REQUESTS_PER_DAY = 2000;
const MAX_DEVICES = 50;
const MAX_BROWSERS = 10;
const BATCH = 200;

const KINDS: string[] = problemKind.members.map((member) => member.value);
const TIMINGS: string[] = timingName.members.map((member) => member.value);

export const collectsFromAll = async (ctx: QueryCtx): Promise<boolean> =>
	(await ctx.db.query("siteSettings").first())?.reportsFromAll ?? false;

export const collectsFromAllInternal = internalQuery({
	args: {},
	handler: async (ctx): Promise<boolean> => collectsFromAll(ctx),
});

// ── Coming in ────────────────────────────────────────────────────────────

const headers = {
	// Nothing here depends on cookies the browser adds by itself.
	"access-control-allow-origin": "*",
	"access-control-allow-headers": "content-type, better-auth-cookie",
	"access-control-max-age": "86400",
};
const answer = (status: number) => new Response(null, { status, headers });

export const preflight = httpAction(async () => answer(204));

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: {};
const list = (value: unknown, max: number): Record<string, unknown>[] =>
	Array.isArray(value) ? value.slice(0, max).map(record) : [];
const text = (value: unknown, max: number): string =>
	typeof value === "string" ? value.slice(0, max) : "";
const number = (value: unknown, max: number): number =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(max, Math.max(0, value))
		: 0;

/** Only what is expected, no longer than expected. */
const clean = (body: unknown): DeviceReport => {
	const from = record(body);
	return {
		deviceId: text(from.deviceId, 64),
		deviceKind: text(from.deviceKind, 20),
		version: text(from.version, 40),
		user: typeof from.user === "string" ? from.user : null,
		problems: list(from.problems, MAX_PROBLEMS)
			.filter((problem) => KINDS.includes(String(problem.kind)))
			.map((problem) => ({
				id: text(problem.id, 64),
				kind: problem.kind as ProblemKind,
				title: text(problem.title, 200) || "Unknown",
				detail: text(problem.detail, 2000),
				page: text(problem.page, 40),
				ago: number(problem.ago, KEEP_MS),
				steps: list(problem.steps, MAX_STEPS).map((step) => ({
					before: number(step.before, KEEP_MS),
					what: text(step.what, 220),
				})),
			})),
		timings: list(from.timings, MAX_TIMINGS)
			.filter((timing) => TIMINGS.includes(String(timing.name)))
			.map((timing) => ({
				name: timing.name as TimingName,
				ms: number(timing.ms, HOUR_MS),
			})),
	};
};

export const receive = httpAction(async (ctx, request) => {
	const body = await request.text();
	if (body.length > MAX_BODY) {
		return answer(413);
	}
	let parsed: DeviceReport;
	try {
		parsed = clean(JSON.parse(body));
	} catch {
		return answer(400);
	}
	const { user: openedBy, ...sent } = parsed;
	if (!sent.deviceId) {
		return answer(400);
	}
	const session = request.headers.has("better-auth-cookie")
		? await createAuth(ctx).api.getSession({
				headers: request.headers,
				query: { disableRefresh: true },
			})
		: null;
	const isOwner =
		session?.user.emailVerified === true &&
		session.user.email.toLowerCase() === adminEmail();
	const isWanted: boolean =
		isOwner || (await ctx.runQuery(internal.deviceLog.collectsFromAllInternal));
	if (!isWanted) {
		return answer(403);
	}
	const externalId = session?.user.id;
	const isSaved: boolean = await ctx.runMutation(internal.deviceLog.save, {
		...sent,
		browser: describeDevice(request.headers.get("user-agent") ?? ""),
		externalId:
			openedBy === null || openedBy === externalId ? externalId : undefined,
	});
	return answer(isSaved ? 204 : 429);
});

const count = async (
	ctx: MutationCtx,
	browser: string,
	name: ProblemKind | TimingName | "requests",
	amount: number,
	ranges?: number[],
): Promise<number> => {
	const day = Math.floor(Date.now() / DAY_MS) * DAY_MS;
	const row = await ctx.db
		.query("deviceDays")
		.withIndex("by_day", (q) =>
			q.eq("day", day).eq("browser", browser).eq("name", name),
		)
		.first();
	if (row) {
		await ctx.db.patch("deviceDays", row._id, {
			count: row.count + amount,
			...(ranges ? { ranges: addCounts(row.ranges ?? [], ranges) } : {}),
		});
	} else {
		await ctx.db.insert("deviceDays", {
			day,
			browser,
			name,
			count: amount,
			ranges,
		});
	}
	return (row?.count ?? 0) + amount;
};

const withNew = (known: string[], value: string, max: number): string[] =>
	known.includes(value) || known.length >= max ? known : [...known, value];

/** False once today's limit is reached. */
export const save = internalMutation({
	args: {
		...reportFields,
		browser: v.string(),
		externalId: v.optional(v.string()),
	},
	handler: async (ctx, args): Promise<boolean> => {
		if ((await count(ctx, "", "requests", 1)) > MAX_REQUESTS_PER_DAY) {
			return false;
		}
		const { browser, deviceId } = args;
		const now = Date.now();

		for (const name of new Set(args.timings.map((timing) => timing.name))) {
			const ranges = new Array<number>(RANGES).fill(0);
			const own = args.timings.filter((timing) => timing.name === name);
			for (const { ms } of own) {
				ranges[rangeOf(ms)] += 1;
			}
			await count(ctx, browser, name, own.length, ranges);
		}

		const recent = await ctx.db
			.query("deviceReports")
			.withIndex("by_device", (q) =>
				q.eq("deviceId", deviceId).gt("_creationTime", now - HOUR_MS),
			)
			.take(MAX_PER_DEVICE_AND_HOUR);
		const seen = new Set(recent.map((entry) => entry.reportId));
		for (const problem of args.problems) {
			if (seen.has(problem.id) || seen.size >= MAX_PER_DEVICE_AND_HOUR) {
				continue;
			}
			seen.add(problem.id);
			const { id: reportId, kind, title, ago, ...rest } = problem;
			const happenedAt = now - ago;
			const key = `${kind}:${title.replace(/\d+/g, "#")}`;
			const known = await ctx.db
				.query("deviceProblems")
				.withIndex("by_key", (q) => q.eq("key", key))
				.first();
			let problemId = known?._id;
			if (known) {
				await ctx.db.patch("deviceProblems", known._id, {
					count: known.count + 1,
					lastAt: Math.max(known.lastAt, happenedAt),
					browsers: withNew(known.browsers, browser, MAX_BROWSERS),
					devices: withNew(known.devices, deviceId, MAX_DEVICES),
					// One that waited on the device since before the fix proves nothing.
					fixedAt:
						known.fixedAt !== undefined && happenedAt > known.fixedAt
							? undefined
							: known.fixedAt,
				});
			} else {
				problemId = await ctx.db.insert("deviceProblems", {
					key,
					kind,
					title,
					count: 1,
					firstAt: happenedAt,
					lastAt: happenedAt,
					browsers: [browser],
					devices: [deviceId],
				});
			}
			if (problemId) {
				await ctx.db.insert("deviceReports", {
					...rest,
					problemId,
					reportId,
					happenedAt,
					externalId: args.externalId,
					deviceId,
					deviceKind: args.deviceKind,
					browser,
					version: args.version,
				});
			}
			await count(ctx, browser, kind, 1);
		}
		return true;
	},
});

// ── Going away ───────────────────────────────────────────────────────────

export const deleteOld = internalMutation({
	args: {},
	handler: async (ctx) => {
		const cutoff = Date.now() - KEEP_MS;
		const reports = await ctx.db
			.query("deviceReports")
			.withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
			.take(BATCH);
		for (const old of reports) {
			await ctx.db.delete("deviceReports", old._id);
		}
		const problems = await ctx.db
			.query("deviceProblems")
			.withIndex("by_last", (q) => q.lt("lastAt", cutoff))
			.take(BATCH);
		for (const old of problems) {
			// One sent long after it happened still has its report for a while.
			const isUsed = await ctx.db
				.query("deviceReports")
				.withIndex("by_problem", (q) => q.eq("problemId", old._id))
				.first();
			if (!isUsed) {
				await ctx.db.delete("deviceProblems", old._id);
			}
		}
		if (reports.length === BATCH) {
			await ctx.scheduler.runAfter(0, internal.deviceLog.deleteOld);
			return;
		}
		await finishJob(ctx, "reports", "Deleted error reports older than a month");
	},
});

export const eraseAccount = internalMutation({
	args: { externalId: v.string() },
	handler: async (ctx, args) => {
		const reports = await ctx.db
			.query("deviceReports")
			.withIndex("by_external_id", (q) => q.eq("externalId", args.externalId))
			.take(BATCH);
		for (const own of reports) {
			await ctx.db.delete("deviceReports", own._id);
		}
		if (reports.length === BATCH) {
			await ctx.scheduler.runAfter(0, internal.deviceLog.eraseAccount, args);
		}
	},
});

// ── From the command line ────────────────────────────────────────────────

/** The latest reports, without whose they are. */
export const recent = internalQuery({
	args: { limit: v.optional(v.number()) },
	handler: async (ctx, args) => {
		const reports = await ctx.db
			.query("deviceReports")
			.order("desc")
			.take(Math.min(100, args.limit ?? 20));
		return await Promise.all(
			reports.map(async (entry) => {
				const problem = await ctx.db.get("deviceProblems", entry.problemId);
				return {
					happenedAt: new Date(entry.happenedAt).toISOString(),
					kind: problem?.kind,
					title: problem?.title,
					browser: entry.browser,
					deviceKind: entry.deviceKind,
					version: entry.version,
					page: entry.page,
					detail: entry.detail,
					steps: entry.steps.map(
						(step) =>
							`${(step.before / 1000).toFixed(0)} s before: ${step.what}`,
					),
				};
			}),
		);
	},
});
