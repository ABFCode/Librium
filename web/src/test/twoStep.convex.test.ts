import betterAuthTest from "@convex-dev/better-auth/test";
import resendTest from "@convex-dev/resend/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components } from "../../convex/_generated/api";
import { r2 } from "../../convex/r2";
import schema from "../../convex/schema";
import { totp } from "./totp";

// Two-step sign-in over the real sign-in requests. The property that matters:
// once it is on, the password alone gets nobody a session.

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const ADMIN = "owner@test.local";
const email = "sam@test.local";
const password = "a-password";

const setup = async () => {
	const t = convexTest(schema, modules);
	betterAuthTest.register(t);
	resendTest.register(t);
	await owner(t).mutation(api.adminPanel.setSignupsOpen, { open: true });
	return t;
};
type T = ReturnType<typeof convexTest>;
const owner = (t: T) =>
	t.withIdentity({ subject: "owner", email: ADMIN, emailVerified: true });

/** One browser: keeps its cookies as the app does. */
const browser = (t: T) => {
	const cookies = new Map<string, string>();
	return async (path: string, body?: object) => {
		// Clear of the limit on requests per ten seconds, which isn't the point.
		vi.setSystemTime(Date.now() + 11_000);
		const response = await t.fetch(`/api/auth${path}`, {
			method: body ? "POST" : "GET",
			headers: {
				"content-type": "application/json",
				origin: "http://localhost:3000",
				"better-auth-cookie": [...cookies]
					.map(([name, value]) => `${name}=${value}`)
					.join("; "),
			},
			body: body && JSON.stringify(body),
		});
		const set = response.headers.get("set-better-auth-cookie") ?? "";
		for (const [, name, value] of set.matchAll(
			/(?:^|, ?)([\w.-]+)=([^;,]*);/g,
		)) {
			if (value) {
				cookies.set(name, value);
			} else {
				cookies.delete(name);
			}
		}
		return { status: response.status, body: await response.json() };
	};
};

const isSignedIn = async (request: ReturnType<typeof browser>) =>
	Boolean((await request("/get-session")).body?.session);
const signIn = (request: ReturnType<typeof browser>) =>
	request("/sign-in/email", { email, password });

const signUpWithTwoStep = async (t: T) => {
	const request = browser(t);
	const { body } = await request("/sign-up/email", {
		name: "Sam",
		email,
		password,
	});
	const started = await request("/two-factor/enable", { password });
	const key = new URL(started.body.totpURI).searchParams.get("secret") ?? "";
	return {
		id: body.user.id as string,
		request,
		key,
		uri: started.body.totpURI as string,
		backupCodes: started.body.backupCodes as string[],
		confirm: () =>
			request("/two-factor/verify-totp", {
				code: totp(key, Date.now() + 11_000),
			}),
	};
};
const account = async (t: T) =>
	(
		await owner(t).query(api.adminPanel.listAccounts, {
			paginationOpts: { numItems: 5, cursor: null },
		})
	).page[0];

beforeEach(() => {
	vi.stubEnv("ADMIN_EMAIL", ADMIN);
	vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.spyOn(r2, "deleteObject").mockResolvedValue(undefined);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("two-step sign-in", () => {
	test("asks nothing until a first code proves the app works", async () => {
		const t = await setup();
		const { uri, confirm, request } = await signUpWithTwoStep(t);
		expect(uri).toContain("Librium");
		// Set up but never confirmed: they must not be locked out.
		expect(await isSignedIn(browser(t))).toBe(false);
		const other = browser(t);
		expect((await signIn(other)).body.twoFactorRedirect).toBeUndefined();
		expect(await isSignedIn(other)).toBe(true);

		expect((await confirm()).status).toBe(200);
		expect(await isSignedIn(request)).toBe(true);
		expect((await account(t)).hasTwoStep).toBe(true);
	});

	test("then the password alone gets no session, and a code does", async () => {
		const t = await setup();
		const { key, confirm } = await signUpWithTwoStep(t);
		await confirm();
		const request = browser(t);
		expect((await signIn(request)).body).toMatchObject({
			twoFactorRedirect: true,
		});
		expect(await isSignedIn(request)).toBe(false);
		const code = (at: number) => totp(key, at);
		const wrong = await request("/two-factor/verify-totp", {
			code: code(Date.now() - 600_000),
		});
		expect(wrong).toMatchObject({
			status: 401,
			body: { code: "INVALID_CODE" },
		});
		expect(await isSignedIn(request)).toBe(false);
		const right = await request("/two-factor/verify-totp", {
			code: code(Date.now() + 11_000),
		});
		expect(right.status).toBe(200);
		expect(await isSignedIn(request)).toBe(true);
	});

	test("a backup code works once", async () => {
		const t = await setup();
		const { backupCodes, confirm } = await signUpWithTwoStep(t);
		await confirm();
		expect(backupCodes).toHaveLength(10);
		const use = async () => {
			const request = browser(t);
			await signIn(request);
			await request("/two-factor/verify-backup-code", { code: backupCodes[3] });
			return await isSignedIn(request);
		};
		expect(await use()).toBe(true);
		expect(await use()).toBe(false);
	});

	test("guessing locks the second step, even for the right code", async () => {
		const t = await setup();
		const { key, confirm } = await signUpWithTwoStep(t);
		await confirm();
		const attempt = async (code: () => string) => {
			const request = browser(t);
			await signIn(request);
			return (await request("/two-factor/verify-totp", { code: code() })).body
				.code;
		};
		for (let i = 0; i < 10; i++) {
			expect(await attempt(() => "000000")).toBe("INVALID_CODE");
		}
		const right = () => totp(key, Date.now() + 11_000);
		expect(await attempt(right)).toBe("ACCOUNT_TEMPORARILY_LOCKED");
		vi.setSystemTime(Date.now() + 16 * 60_000);
		expect(await attempt(right)).toBeUndefined();
	});

	test("turning it off takes the password", async () => {
		const t = await setup();
		const { request, confirm } = await signUpWithTwoStep(t);
		await confirm();
		const off = (word: string) =>
			request("/two-factor/disable", { password: word });
		expect((await off("wrong")).body.code).toBe("INVALID_PASSWORD");
		expect((await account(t)).hasTwoStep).toBe(true);
		expect((await off(password)).status).toBe(200);
		const other = browser(t);
		await signIn(other);
		expect(await isSignedIn(other)).toBe(true);
	});

	test("the owner can turn it off for someone, but not for themselves", async () => {
		const t = await setup();
		const { id, confirm } = await signUpWithTwoStep(t);
		await confirm();
		await owner(t).mutation(api.adminPanel.turnOffTwoStep, { id });
		await owner(t).mutation(api.adminPanel.turnOffTwoStep, { id }); // harmless
		const request = browser(t);
		await signIn(request);
		expect(await isSignedIn(request)).toBe(true);
		const log = await owner(t).query(api.adminPanel.accountDetail, { id });
		expect(log.actions.map((entry) => entry.action)).toEqual([
			"twoStepOff",
			"joined",
		]);
		vi.stubEnv("ADMIN_EMAIL", email);
		await expect(
			t
				.withIdentity({ subject: id, email, emailVerified: true })
				.mutation(api.adminPanel.turnOffTwoStep, { id }),
		).rejects.toThrow(/admin account/);
	});

	test("its key goes with a deleted account", async () => {
		const t = await setup();
		const { id, confirm } = await signUpWithTwoStep(t);
		await confirm();
		await owner(t).mutation(api.adminPanel.deleteAccount, { id });
		const left = await t.run((ctx) =>
			ctx.runQuery(components.betterAuth.adapter.findMany, {
				model: "twoFactor",
				paginationOpts: { numItems: 5, cursor: null },
			}),
		);
		expect(left.page).toEqual([]);
	});
});
