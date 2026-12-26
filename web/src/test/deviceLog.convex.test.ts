import betterAuthTest from "@convex-dev/better-auth/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, components, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { rangeOf, timeAt } from "../../convex/speed";

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const ADMIN = "owner@test.local";
const DAY = 24 * 60 * 60 * 1000;
const FIREFOX = "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Firefox/162.0";
const PASSWORD = "a-long-password-123";

const setup = () => {
	const t = convexTest(schema, modules);
	betterAuthTest.register(t);
	return t;
};
type T = ReturnType<typeof setup>;

/** Someone with a real session, and the cookie their device sends along. */
const signUp = async (t: T, email: string) => {
	await t.run(async (ctx) => {
		const settings = await ctx.db.query("siteSettings").first();
		if (settings) {
			await ctx.db.patch("siteSettings", settings._id, { signupsOpen: true });
		} else {
			await ctx.db.insert("siteSettings", { signupsOpen: true, updatedAt: 1 });
		}
	});
	const response = await t.fetch("/api/auth/sign-up/email", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: "http://localhost:3000",
			"better-auth-cookie": "",
		},
		body: JSON.stringify({ name: "Someone", email, password: PASSWORD }),
	});
	expect(response.status).toBe(200);
	const { user } = (await response.json()) as { user: { id: string } };
	await t.run((ctx) =>
		ctx.runMutation(components.betterAuth.adapter.updateOne, {
			input: {
				model: "user",
				where: [{ field: "email", value: email }],
				update: { emailVerified: true },
			},
		} as never),
	);
	const cookies =
		response.headers.get("set-better-auth-cookie") ??
		response.headers.get("set-cookie") ??
		"";
	const cookie = /[\w.-]*session_token=[^;]+/.exec(cookies)?.[0] ?? "";
	expect(cookie).not.toBe("");
	return { id: user.id, cookie };
};

const problem = (more: object = {}) => ({
	id: crypto.randomUUID(),
	kind: "connection",
	title: "No answer after 10 s",
	detail: "",
	page: "/admin",
	ago: 1000,
	steps: [{ before: 500, what: "Went to /admin" }],
	...more,
});

const send = async (t: T, more: object = {}, cookie = "") =>
	(
		await t.fetch("/device-log", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"user-agent": FIREFOX,
				...(cookie ? { "better-auth-cookie": cookie } : {}),
			},
			body: JSON.stringify({
				deviceId: "phone-1",
				deviceKind: "phone",
				version: "1.0 abc",
				user: null,
				problems: [],
				timings: [],
				...more,
			}),
		})
	).status;

const owner = (t: T) =>
	t.withIdentity({ subject: "o", email: ADMIN, emailVerified: true });
const allowAll = (t: T) =>
	owner(t).mutation(api.adminPanel.setReportsFromAll, { isOn: true });
const problems = (t: T) => owner(t).query(api.adminPanel.listProblems);
const rows = (t: T, table: "deviceReports" | "deviceProblems" | "deviceDays") =>
	t.run((ctx) => ctx.db.query(table).collect());

beforeEach(() => {
	vi.stubEnv("ADMIN_EMAIL", ADMIN);
	vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
	vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

test("only the owner's reports are kept until everyone's are wanted", async () => {
	const t = setup();
	const bob = await signUp(t, "bob@test.local");
	expect(await send(t, { problems: [problem()] })).toBe(403);
	expect(await send(t, { problems: [problem()] }, bob.cookie)).toBe(403);
	expect(await rows(t, "deviceDays")).toEqual([]);

	const me = await signUp(t, ADMIN);
	expect(await send(t, { problems: [problem()] }, me.cookie)).toBe(204);
	expect(await rows(t, "deviceReports")).toMatchObject([
		{ externalId: me.id, browser: "Firefox on Android", page: "/admin" },
	]);

	await allowAll(t);
	expect(await send(t, { problems: [problem()] })).toBe(204);
	expect(await send(t, { problems: [problem()] }, bob.cookie)).toBe(204);
	expect(
		(await rows(t, "deviceReports")).map((row) =>
			"externalId" in row ? row.externalId : undefined,
		),
	).toEqual([me.id, undefined, bob.id]);
});

test("a report from before someone else signed in isn't put down to them", async () => {
	const t = setup();
	await allowAll(t);
	const bob = await signUp(t, "bob@test.local");
	await send(t, { user: "someone-else", problems: [problem()] }, bob.cookie);
	const [report] = await rows(t, "deviceReports");
	expect(report).not.toHaveProperty("externalId");
	expect(JSON.stringify(await rows(t, "deviceReports"))).not.toContain(
		"session_token",
	);
});

test("repeats are one problem, which comes back after being fixed", async () => {
	const t = setup();
	await allowAll(t);
	const again = problem();
	await send(t, { problems: [again] });
	// The same one, sent again because its answer got lost.
	await send(t, { problems: [again] });
	await send(t, { problems: [problem({ title: "No answer after 12 s" })] });
	await send(t, { deviceId: "pc", problems: [problem({ kind: "crash" })] });
	const list = await problems(t);
	expect(
		list.map(({ kind, count, devices }) => [kind, count, devices]),
	).toEqual(
		expect.arrayContaining([
			["connection", 2, 1],
			["crash", 1, 1],
		]),
	);
	expect(list).toHaveLength(2);
	const { id } = list.find((p) => p.kind === "connection") ?? list[0];
	const isFixed = async () =>
		(await problems(t)).find((p) => p.id === id)?.fixedAt !== undefined;
	await owner(t).mutation(api.adminPanel.setProblemFixed, {
		problemId: id,
		isFixed: true,
	});
	// It happened before the fix and only arrived now.
	await send(t, { problems: [problem({ ago: DAY })] });
	expect(await isFixed()).toBe(true);
	await new Promise((resolve) => setTimeout(resolve, 5));
	await send(t, { problems: [problem({ ago: 0 })] });
	expect(await isFixed()).toBe(false);
	const reports = await owner(t).query(api.adminPanel.listReports, {
		problemId: id,
	});
	expect(reports).toHaveLength(4);
	expect(reports[0]).toMatchObject({
		steps: [{ before: 500, what: "Went to /admin" }],
	});
});

test("what doesn't belong in a report is refused, cut or left out", async () => {
	const t = setup();
	await allowAll(t);
	const raw = (body: string) =>
		t.fetch("/device-log", { method: "POST", body });
	expect((await raw("{")).status).toBe(400);
	expect((await raw("null")).status).toBe(400);
	expect((await raw("x".repeat(60_001))).status).toBe(413);
	expect(
		await send(t, {
			problems: [
				problem({ detail: "x".repeat(9000), secret: "y", steps: "none" }),
				problem({ kind: "nonsense" }),
				null,
			],
			timings: [
				{ name: "nonsense", ms: 1 },
				{ name: "start", ms: "soon" },
			],
		}),
	).toBe(204);
	const [report, ...others] = await rows(t, "deviceReports");
	expect(others).toEqual([]);
	expect(report).toMatchObject({ steps: [], detail: "x".repeat(2000) });
	expect(report).not.toHaveProperty("secret");
});

test("one device, and everyone in a day, can only send so much", async () => {
	const t = setup();
	await allowAll(t);
	for (let i = 0; i < 8; i++) {
		await send(t, {
			problems: Array.from({ length: 5 }, () => problem()),
		});
	}
	expect(await rows(t, "deviceReports")).toHaveLength(30);
	await t.run(async (ctx) => {
		const row = (await ctx.db.query("deviceDays").collect()).find(
			(entry) => entry.name === "requests",
		);
		if (row) {
			await ctx.db.patch("deviceDays", row._id, { count: 2000 });
		}
	});
	expect(await send(t, { deviceId: "pc", problems: [problem()] })).toBe(429);
	expect(await rows(t, "deviceReports")).toHaveLength(30);
});

test("times become counts per day and browser", async () => {
	const t = setup();
	await allowAll(t);
	const timings = [100, 200, 200, 9000].map((ms) => ({ name: "openBook", ms }));
	await send(t, { timings });
	await send(t, { timings: [{ name: "openBook", ms: 210 }] });
	const [row, ...others] = await owner(t).query(api.adminPanel.deviceSpeed);
	expect(others).toEqual([]);
	expect(row).toMatchObject({
		browser: "Firefox on Android",
		name: "openBook",
	});
	expect(row.ranges.reduce((a, b) => a + b, 0)).toBe(5);
	expect(timeAt(row.ranges, 0.5)).toBeGreaterThan(140);
	expect(timeAt(row.ranges, 0.5)).toBeLessThan(290);
	expect(timeAt(row.ranges, 1)).toBeGreaterThan(8000);
	expect(timeAt([], 0.5)).toBeNull();
	expect([rangeOf(0), rangeOf(50), rangeOf(51), rangeOf(1e9)]).toEqual([
		0, 0, 1, 25,
	]);
});

test("reports go after a month and with the account, totals stay", async () => {
	vi.useFakeTimers();
	const t = setup();
	await allowAll(t);
	const bob = await signUp(t, "bob@test.local");
	await send(t, { problems: [problem()] }, bob.cookie);
	await send(t, { problems: [problem({ kind: "crash" })] });
	await owner(t).mutation(api.adminPanel.deleteAccount, { id: bob.id });
	await t.finishAllScheduledFunctions(vi.runAllTimers);
	expect(await rows(t, "deviceReports")).toHaveLength(1);

	vi.setSystemTime(Date.now() + 31 * DAY);
	await send(t, { problems: [problem({ kind: "book" })] });
	await t.mutation(internal.deviceLog.deleteOld);
	expect(await rows(t, "deviceReports")).toHaveLength(1);
	expect((await problems(t)).map((p) => p.kind)).toEqual(["book"]);
	expect((await rows(t, "deviceDays")).length).toBeGreaterThan(3);
});
