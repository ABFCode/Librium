import { createHmac } from "node:crypto";
import betterAuthTest from "@convex-dev/better-auth/test";
import resendTest from "@convex-dev/resend/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../../convex/_generated/api";
import { resend, sendAuthEmail } from "../../convex/email";
import schema from "../../convex/schema";

vi.mock("../../convex/email", async (original) => ({
	...(await original<typeof import("../../convex/email")>()),
	sendAuthEmail: vi.fn(async () => {}),
}));

// The admin page's functions are public endpoints that read across accounts.
// The property that matters: only the confirmed ADMIN_EMAIL account gets
// anything out of any of them.

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const ADMIN = "owner@test.local";

const setup = () => {
	const t = convexTest(schema, modules);
	betterAuthTest.register(t);
	resendTest.register(t);
	return t;
};
type T = ReturnType<typeof setup>;

const as = (t: T, email: string, emailVerified = true) =>
	t.withIdentity({ subject: `auth-${email}`, email, emailVerified });

const addAuthUser = async (t: T, email: string, createdAt = 1) => {
	const user = await t.run((ctx) =>
		ctx.runMutation(components.betterAuth.adapter.create, {
			input: {
				model: "user",
				data: {
					email,
					name: email,
					emailVerified: true,
					createdAt,
					updatedAt: createdAt,
				},
			},
		}),
	);
	return (user as { _id: string })._id;
};

const page = { paginationOpts: { numItems: 10, cursor: null } };

const calls: Record<
	string,
	(who: ReturnType<typeof as> | T) => Promise<unknown>
> = {
	siteStatus: (who) => who.query(api.adminPanel.siteStatus),
	listAccounts: (who) => who.query(api.adminPanel.listAccounts, page),
	dailyReaders: (who) => who.query(api.adminPanel.dailyReaders),
	listEmails: (who) => who.query(api.adminPanel.listEmails, page),
	recentActions: (who) => who.query(api.adminPanel.recentActions),
	accountDetail: (who) => who.query(api.adminPanel.accountDetail, { id: "x" }),
	signOutEverywhere: (who) =>
		who.mutation(api.adminPanel.signOutEverywhere, {
			email: "bob@test.local",
		}),
	setSignupsOpen: (who) =>
		who.mutation(api.adminPanel.setSignupsOpen, { open: true }),
	inviteAccount: (who) =>
		who.action(api.adminPanel.inviteAccount, {
			email: "new@test.local",
			name: "",
		}),
	setFreeSupporter: (who) =>
		who.mutation(api.adminPanel.setFreeSupporter, {
			email: "bob@test.local",
			free: true,
		}),
	setSuspended: (who) =>
		who.mutation(api.adminPanel.setSuspended, {
			email: "bob@test.local",
			suspended: true,
		}),
	sendPasswordLink: (who) =>
		who.action(api.adminPanel.sendPasswordLink, { email: "bob@test.local" }),
	deleteAccount: (who) =>
		who.action(api.adminPanel.deleteAccount, { email: "bob@test.local" }),
};

beforeEach(() => vi.stubEnv("ADMIN_EMAIL", ADMIN));
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("who gets in", () => {
	test("every public admin function is in the refusal list below", async () => {
		const exported = await import("../../convex/adminPanel");
		expect(Object.keys(exported).sort()).toEqual(
			["access", ...Object.keys(calls)].sort(),
		);
	});

	test.each(Object.keys(calls))("%s refuses everyone else", async (name) => {
		const t = setup();
		await addAuthUser(t, "bob@test.local");
		const refusal = /Only the site owner/;
		await expect(calls[name](t)).rejects.toThrow(refusal);
		await expect(calls[name](as(t, "bob@test.local"))).rejects.toThrow(refusal);
		// Right address, never confirmed.
		await expect(calls[name](as(t, ADMIN, false))).rejects.toThrow(refusal);
		// No admin configured: nobody is one, whatever their address.
		vi.stubEnv("ADMIN_EMAIL", "");
		await expect(calls[name](as(t, ADMIN))).rejects.toThrow(refusal);
		await expect(calls[name](as(t, ""))).rejects.toThrow(refusal);

		// And nothing happened.
		vi.stubEnv("ADMIN_EMAIL", ADMIN);
		const { page: accounts } = await as(t, ADMIN).query(
			api.adminPanel.listAccounts,
			page,
		);
		expect(accounts.map((a) => a.email)).toEqual(["bob@test.local"]);
		expect(
			await t.run((ctx) => ctx.db.query("siteSettings").collect()),
		).toEqual([]);
		expect(
			await t.run((ctx) => ctx.db.query("supporterGrants").collect()),
		).toEqual([]);
		expect(await t.run((ctx) => ctx.db.query("suspensions").collect())).toEqual(
			[],
		);
	});

	test("access tells the owner, an unconfirmed owner and strangers apart", async () => {
		const t = setup();
		const access = (who: ReturnType<typeof as> | T) =>
			who.query(api.adminPanel.access);
		expect(await access(as(t, ADMIN))).toBe("granted");
		expect(await access(as(t, "Owner@Test.local"))).toBe("granted");
		expect(await access(as(t, ADMIN, false))).toBe("unconfirmed");
		expect(await access(as(t, "bob@test.local"))).toBe("none");
		expect(await access(t)).toBe("none");
	});
});

describe("sign-up switch", () => {
	test("the environment decides until the switch is used, then the switch does", async () => {
		const t = setup();
		const owner = as(t, ADMIN);
		const isOpen = () => t.query(api.config.signupEnabled);
		const initial = await isOpen();
		await owner.mutation(api.adminPanel.setSignupsOpen, { open: !initial });
		expect(await isOpen()).toBe(!initial);
		await owner.mutation(api.adminPanel.setSignupsOpen, { open: initial });
		expect(await isOpen()).toBe(initial);
		expect(
			await t.run((ctx) => ctx.db.query("siteSettings").collect()),
		).toHaveLength(1);
	});
});

describe("accounts", () => {
	test("lists newest first with backed-up bytes only, across pages", async () => {
		const t = setup();
		const readerId = await addAuthUser(t, "reader@test.local", 1);
		await addAuthUser(t, "never-opened@test.local", 2);
		await t.run(async (ctx) => {
			const ownerId = await ctx.db.insert("users", {
				authProvider: "better-auth",
				externalId: readerId,
				email: "reader@test.local",
				createdAt: 1,
			});
			const book = { ownerId, title: "x", createdAt: 1, updatedAt: 1 };
			const bookId = await ctx.db.insert("books", {
				...book,
				epubKey: "k",
				fileSize: 500,
			});
			// Upload never finished: a book, but no stored bytes.
			await ctx.db.insert("books", { ...book, fileSize: 9000 });
			await ctx.db.insert("userBooks", {
				userId: ownerId,
				bookId,
				lastSectionIndex: 0,
				updatedAt: 1,
				lastActivityAt: 77,
			});
		});
		const list = (cursor: string | null) =>
			as(t, ADMIN).query(api.adminPanel.listAccounts, {
				paginationOpts: { numItems: 1, cursor },
			});
		const first = await list(null);
		expect(first.page).toMatchObject([
			{ email: "never-opened@test.local", hasSignedIn: false, bookCount: 0 },
		]);
		const second = await list(first.continueCursor);
		expect(second.page).toMatchObject([
			{
				email: "reader@test.local",
				hasSignedIn: true,
				bookCount: 2,
				usedBytes: 500,
				lastReadAt: 77,
			},
		]);
	});

	test("open pages neither repeat nor skip anyone when accounts come and go", async () => {
		const t = setup();
		for (const n of [1, 2, 3, 4]) {
			await addAuthUser(t, `${n}@test.local`, n);
		}
		const list = async (cursor: string | null, endCursor?: string) => {
			const result = await as(t, ADMIN).query(api.adminPanel.listAccounts, {
				paginationOpts: { numItems: 2, cursor, endCursor },
			});
			return {
				emails: result.page.map((a) => a.email[0]),
				end: result.continueCursor,
			};
		};
		const first = await list(null);
		const second = await list(first.end);
		expect([first.emails, second.emails]).toEqual([
			["4", "3"],
			["2", "1"],
		]);
		await addAuthUser(t, "5@test.local", 5);
		await as(t, ADMIN).action(api.adminPanel.deleteAccount, {
			email: "3@test.local",
		});
		expect((await list(null, first.end)).emails).toEqual(["5", "4"]);
		await addAuthUser(t, "6@test.local", 6);
		expect((await list(null, first.end)).emails).toEqual(["6", "5", "4"]);
		expect((await list(first.end, second.end)).emails).toEqual(["2", "1"]);
	});

	test("the admin's own account can't be deleted", async () => {
		const t = setup();
		await addAuthUser(t, ADMIN);
		await expect(
			as(t, ADMIN).action(api.adminPanel.deleteAccount, {
				email: " Owner@test.local ",
			}),
		).rejects.toThrow(/can't be deleted/);
	});

	test("an invite refuses a taken or malformed address", async () => {
		const t = setup();
		await addAuthUser(t, "bob@test.local");
		const invite = (email: string) =>
			as(t, ADMIN).action(api.adminPanel.inviteAccount, { email, name: "" });
		await expect(invite("Bob@test.local")).rejects.toThrow(/already has/);
		await expect(invite("not-an-email")).rejects.toThrow(/look like/);
	});
});

describe("suspending", () => {
	const email = "bob@test.local";
	const suspend = (t: T, suspended: boolean, who = email) =>
		as(t, ADMIN).mutation(api.adminPanel.setSuspended, {
			email: who,
			suspended,
		});
	const post = async (t: T, path: string, body: object, token?: string) =>
		await t.fetch(`/api/auth${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: "http://localhost:3000",
				...(token ? { authorization: `Bearer ${token}` } : {}),
			},
			body: JSON.stringify(body),
		});
	const sessions = async (t: T) =>
		await t.run(async (ctx) => {
			const { page: rows } = await ctx.runQuery(
				components.betterAuth.adapter.findMany,
				{ model: "session", paginationOpts: { numItems: 500, cursor: null } },
			);
			return rows as { userId: string }[];
		});

	test("ends every session, refuses new ones and writes, and lifting it undoes all of that", async () => {
		vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
		const t = setup();
		await as(t, ADMIN).mutation(api.adminPanel.setSignupsOpen, { open: true });
		const signUp = async (address: string) => {
			const response = await post(t, "/sign-up/email", {
				name: "x",
				email: address,
				password: "a-password",
			});
			return (await response.json()).user.id as string;
		};
		const signIn = async () => {
			const response = await post(t, "/sign-in/email", {
				email,
				password: "a-password",
			});
			return { status: response.status, body: await response.json() };
		};
		const bobId = await signUp(email);
		const eveId = await signUp("eve@test.local");
		// More than one batch of sessions.
		await t.run(async (ctx) => {
			for (let i = 0; i < 230; i++) {
				await ctx.runMutation(components.betterAuth.adapter.create, {
					input: {
						model: "session",
						data: {
							userId: bobId,
							token: `t${i}`,
							expiresAt: Date.now() + 1e9,
							createdAt: 1,
							updatedAt: 1,
						},
					},
				});
			}
		});
		const save = (subject: string) =>
			t.withIdentity({ subject }).mutation(api.collections.createCollection, {
				name: "Shelf",
				clientKey: crypto.randomUUID(),
			});
		await save(bobId);

		await suspend(t, true);
		await suspend(t, true); // twice is harmless
		expect((await sessions(t)).map((s) => s.userId)).toEqual([eveId]);
		expect(await signIn()).toMatchObject({
			status: 403,
			body: { message: "This account is suspended." },
		});
		// A token from before the suspension: no writes, but the library must
		// not look empty, or the device could take that for the truth.
		await expect(save(bobId)).rejects.toThrow(/suspended/);
		const bob = t.withIdentity({ subject: bobId });
		expect(await bob.query(api.collections.listByUser)).toHaveLength(1);
		await save(eveId);

		await suspend(t, false);
		expect((await signIn()).status).toBe(200);
		await save(bobId);
	});

	test("a wrong password never reveals the suspension", async () => {
		vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
		const t = setup();
		await as(t, ADMIN).mutation(api.adminPanel.setSignupsOpen, { open: true });
		await post(t, "/sign-up/email", {
			name: "x",
			email,
			password: "a-password",
		});
		await suspend(t, true);
		const response = await post(t, "/sign-in/email", {
			email,
			password: "wrong-password",
		});
		expect(await response.text()).not.toMatch(/suspended/i);
	});

	test("never applies to the admin, and goes with the account", async () => {
		const t = setup();
		await addAuthUser(t, ADMIN);
		await addAuthUser(t, email);
		await expect(suspend(t, true, " Owner@test.local ")).rejects.toThrow(
			/can't be suspended/,
		);
		await suspend(t, true);
		await as(t, ADMIN).action(api.adminPanel.deleteAccount, { email });
		expect(await t.run((ctx) => ctx.db.query("suspensions").collect())).toEqual(
			[],
		);
	});
});

describe("what became of the last email", () => {
	test("a bounce Resend reports shows on the account, until a newer email", async () => {
		const t = setup();
		const externalId = await addAuthUser(t, "typo@test.local");
		const send = async (resendId: string) => {
			const emailId = await t.run(async (ctx) => {
				const id = await ctx.runMutation(
					components.resend.lib.createManualEmail,
					{ from: "a@test.local", to: "typo@test.local", subject: "x" },
				);
				await ctx.runMutation(components.resend.lib.updateManualEmail, {
					emailId: id,
					status: "sent",
					resendId,
				});
				return id;
			});
			await t.mutation(internal.email.recordEmailInternal, {
				externalId,
				kind: "invite",
				emailId,
			});
		};
		const report = (type: string, resendId: string, extra: object = {}) =>
			t.run((ctx) =>
				ctx.runMutation(components.resend.lib.handleEmailEvent, {
					event: {
						type,
						created_at: "2026-01-01T00:00:00Z",
						data: {
							email_id: resendId,
							created_at: "2026-01-01T00:00:00Z",
							from: "a@test.local",
							to: ["typo@test.local"],
							subject: "x",
							...extra,
						},
					},
				}),
			);
		const lastEmail = async () =>
			(await as(t, ADMIN).query(api.adminPanel.listAccounts, page)).page[0]
				.lastEmail;

		expect(await lastEmail()).toBeNull();
		await send("one");
		expect(await lastEmail()).toMatchObject({
			kind: "invite",
			outcome: "sent",
			isProblem: false,
		});
		await report("email.bounced", "one", {
			bounce: {
				message: "No such mailbox",
				subType: "General",
				type: "Permanent",
			},
		});
		expect(await lastEmail()).toMatchObject({
			outcome: "bounced",
			isProblem: true,
		});
		await send("two");
		await report("email.delivered", "two");
		expect(await lastEmail()).toMatchObject({
			outcome: "delivered",
			isProblem: false,
		});
		await report("email.complained", "two");
		expect(await lastEmail()).toMatchObject({ outcome: "spam" });

		// The log keeps both, newest first, and the account's page shows them.
		const outcomes = (emails: { outcome: string }[]) =>
			emails.map((email) => email.outcome);
		const log = await as(t, ADMIN).query(api.adminPanel.listEmails, page);
		expect(outcomes(log.page)).toEqual(["spam", "bounced"]);
		const detail = await as(t, ADMIN).query(api.adminPanel.accountDetail, {
			id: externalId,
		});
		expect(outcomes(detail.emails)).toEqual(["spam", "bounced"]);
	});

	test("the report address is closed without a secret and refuses forged reports", async () => {
		const t = setup();
		const secret = "c2VjcmV0LXNlY3JldC1zZWNyZXQ=";
		const report = async (key: string) => {
			const body = "{}";
			const timestamp = Math.floor(Date.now() / 1000).toString();
			const signature = createHmac("sha256", Buffer.from(key, "base64"))
				.update(`msg.${timestamp}.${body}`)
				.digest("base64");
			const response = await t.fetch("/resend-webhook", {
				method: "POST",
				headers: {
					"svix-id": "msg",
					"svix-timestamp": timestamp,
					"svix-signature": `v1,${signature}`,
				},
				body,
			});
			return response.status;
		};
		vi.stubEnv("RESEND_WEBHOOK_SECRET", "");
		expect(await report(secret)).toBe(404);
		vi.stubEnv("RESEND_WEBHOOK_SECRET", `whsec_${secret}`);
		// Read once when the backend starts, so set it by hand here.
		resend.config.webhookSecret = `whsec_${secret}`;
		expect(await report("Zm9yZ2VkLWZvcmdlZC1mb3JnZWQ=")).toBe(400);
		expect(await report(secret)).toBe(201);
	});
});

describe("password links", () => {
	test("an invite repeats until a password is chosen, and each link opens librium.dev and works once", async () => {
		vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
		const t = setup();
		const owner = as(t, ADMIN);
		const email = "sam@test.local";
		const INVITE = "Your Librium account is ready";
		const RESET = "Reset your Librium password";
		const DAY = 24 * 60 * 60 * 1000;
		const isPending = async () =>
			(await owner.query(api.adminPanel.listAccounts, page)).page[0]
				.isInvitePending;
		const lastLink = (subject: string) => {
			const mail = vi.mocked(sendAuthEmail).mock.lastCall?.[1];
			expect(mail?.to).toBe(email);
			expect(mail?.subject).toBe(subject);
			expect(mail?.text.includes("Hi Sam,")).toBe(subject === INVITE);
			const links = mail?.text.match(/https?:\S+/g) ?? [];
			expect(links).toHaveLength(1);
			const link = new URL(links[0] ?? "");
			expect(link.origin + link.pathname).toBe(
				"http://localhost:3000/reset-password",
			);
			return link.searchParams.get("token");
		};
		const setPassword = async (token: string | null) => {
			const response = await t.fetch("/api/auth/reset-password", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: "http://localhost:3000",
				},
				body: JSON.stringify({ token, newPassword: "a-new-password" }),
			});
			return await response.json();
		};

		await owner.action(api.adminPanel.inviteAccount, { email, name: "Sam" });
		const firstToken = lastLink(INVITE);
		expect(await isPending()).toBe(true);

		// The first link runs out, so the invite goes out again for another week.
		vi.useFakeTimers({ now: Date.now() + 8 * DAY, toFake: ["Date"] });
		expect(await setPassword(firstToken)).toMatchObject({
			code: "INVALID_TOKEN",
		});
		await owner.action(api.adminPanel.sendPasswordLink, { email });
		const inviteToken = lastLink(INVITE);
		vi.setSystemTime(Date.now() + 6 * DAY);
		expect(await setPassword(inviteToken)).toEqual({ status: true });
		expect(await setPassword(inviteToken)).toMatchObject({
			code: "INVALID_TOKEN",
		});

		// They have a password now, so from here on it is a reset.
		expect(await isPending()).toBe(false);
		await owner.action(api.adminPanel.sendPasswordLink, { email });
		expect(await setPassword(lastLink(RESET))).toEqual({ status: true });
	});
});

describe("free Supporter", () => {
	const MB = 1024 * 1024;
	const give = (t: T, email: string, free: boolean) =>
		as(t, ADMIN).mutation(api.adminPanel.setFreeSupporter, { email, free });
	const row = async (t: T, email: string) =>
		(await as(t, ADMIN).query(api.adminPanel.listAccounts, page)).page.find(
			(a) => a.email === email,
		);

	test("raises the limit, and taking it back keeps every book but blocks new ones", async () => {
		vi.stubEnv("QUOTA_ENFORCED", "1");
		vi.stubEnv("FREE_QUOTA_MB", "1");
		vi.stubEnv("SUPPORTER_QUOTA_MB", "5");
		const t = setup();
		const id = await addAuthUser(t, "bob@test.local");
		const otherId = await addAuthUser(t, "eve@test.local");
		const bob = t.withIdentity({ subject: id });
		const eve = t.withIdentity({ subject: otherId });
		await bob.mutation(api.users.ensureViewer);
		await eve.mutation(api.users.ensureViewer);
		let hash = 0;
		const add = (who: typeof bob) =>
			who.mutation(api.books.registerImport, {
				fileName: "b.epub",
				fileSize: 3 * MB,
				sectionCount: 1,
				contentHash: String(++hash).padStart(64, "0"),
				metadata: { title: "T" },
			});
		const storage = (who: typeof bob) => who.query(api.quota.getStorage);

		await expect(add(bob)).rejects.toThrow();
		await give(t, "bob@test.local", true);
		await give(t, "bob@test.local", true); // twice is harmless
		expect(await storage(bob)).toMatchObject({
			plan: "supporter",
			isFreeSupporter: true,
			limitBytes: 5 * MB,
		});
		// Nobody else gets it.
		expect(await storage(eve)).toMatchObject({
			plan: "free",
			isFreeSupporter: false,
		});
		await expect(add(eve)).rejects.toThrow();

		const { bookId } = await add(bob);
		await bob.mutation(internal.books.attachVerified, {
			bookId,
			kind: "epub",
			verifiedSize: 3 * MB,
		});
		await give(t, "bob@test.local", false);
		expect(await storage(bob)).toMatchObject({
			plan: "free",
			usedBytes: 3 * MB,
			limitBytes: MB,
		});
		expect(await row(t, "bob@test.local")).toMatchObject({
			bookCount: 1,
			hasFreeSupporter: false,
		});
		await expect(add(bob)).rejects.toThrow();
	});

	test("works for someone invited who hasn't signed in, and goes with the account", async () => {
		const t = setup();
		await addAuthUser(t, "invited@test.local");
		await give(t, "invited@test.local", true);
		expect(await row(t, "invited@test.local")).toMatchObject({
			hasSignedIn: false,
			plan: "supporter",
			hasFreeSupporter: true,
			hasPaidSupporter: false,
		});
		await as(t, ADMIN).action(api.adminPanel.deleteAccount, {
			email: "invited@test.local",
		});
		expect(await row(t, "invited@test.local")).toBeUndefined();
		expect(
			await t.run((ctx) => ctx.db.query("supporterGrants").collect()),
		).toEqual([]);
	});

	test("refuses an account that is gone", async () => {
		const t = setup();
		await expect(give(t, "nobody@test.local", true)).rejects.toThrow(
			/no longer exists/,
		);
	});
});

describe("activity and devices", () => {
	const DAY = 24 * 60 * 60 * 1000;
	const actions = async (t: T) =>
		(await as(t, ADMIN).query(api.adminPanel.recentActions)).map(
			(entry) => entry.action,
		);

	test("records what changed, once, and forgets the address of a deleted account", async () => {
		const t = setup();
		const owner = as(t, ADMIN);
		const email = "sam@test.local";
		await owner.action(api.adminPanel.inviteAccount, { email, name: "" });
		await owner.action(api.adminPanel.sendPasswordLink, { email });
		for (const free of [true, true, false, false]) {
			await owner.mutation(api.adminPanel.setFreeSupporter, { email, free });
		}
		for (const suspended of [true, true, false, false]) {
			await owner.mutation(api.adminPanel.setSuspended, { email, suspended });
		}
		await owner.action(api.adminPanel.deleteAccount, { email });
		expect(await actions(t)).toEqual([
			"deleted",
			"unsuspended",
			"suspended",
			"supporterRemoved",
			"supporterGiven",
			"inviteResent",
			"invited",
		]);
		const stored = await t.run((ctx) => ctx.db.query("adminLog").collect());
		expect(JSON.stringify(stored)).not.toContain("sam");
	});

	test("lists devices by plain name without the address they came from, and signs them all out", async () => {
		const t = setup();
		const id = await addAuthUser(t, "bob@test.local");
		const addSession = (
			userAgent: string,
			updatedAt: number,
			expiresAt: number,
		) =>
			t.run((ctx) =>
				ctx.runMutation(components.betterAuth.adapter.create, {
					input: {
						model: "session",
						data: {
							userId: id,
							token: `${updatedAt}`,
							userAgent,
							ipAddress: "203.0.113.9",
							expiresAt,
							createdAt: 1,
							updatedAt,
						},
					},
				}),
			);
		const later = Date.now() + DAY;
		await addSession(
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
			1,
			later,
		);
		await addSession(
			"Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
			2,
			later,
		);
		await addSession("Expired", 3, Date.now() - 1);
		const detail = () =>
			as(t, ADMIN).query(api.adminPanel.accountDetail, { id });
		expect((await detail()).devices.map((device) => device.name)).toEqual([
			"Safari on iPhone",
			"Chrome on Windows",
		]);
		expect(JSON.stringify(await detail())).not.toMatch(/203\.0|Mozilla/);
		await as(t, ADMIN).mutation(api.adminPanel.signOutEverywhere, {
			email: "bob@test.local",
		});
		expect((await detail()).devices).toEqual([]);
	});

	test("counts each of yesterday's readers once, however much they read", async () => {
		const t = setup();
		const today = Math.floor(Date.now() / DAY) * DAY;
		await t.run(async (ctx) => {
			// Two books yesterday, one last week, one never.
			for (const [name, reads] of [
				["a", [today - 1, today - DAY]],
				["b", [today - 7 * DAY]],
				["c", []],
			] as const) {
				const userId = await ctx.db.insert("users", {
					authProvider: "better-auth",
					externalId: name,
					createdAt: 1,
				});
				for (const lastActivityAt of reads) {
					const bookId = await ctx.db.insert("books", {
						ownerId: userId,
						title: "x",
						createdAt: 1,
						updatedAt: 1,
					});
					await ctx.db.insert("userBooks", {
						userId,
						bookId,
						lastSectionIndex: 0,
						updatedAt: 1,
						lastActivityAt,
					});
				}
			}
		});
		await t.action(internal.adminStats.recordYesterday);
		await t.action(internal.adminStats.recordYesterday); // twice is harmless
		expect(await as(t, ADMIN).query(api.adminPanel.dailyReaders)).toEqual([
			{ day: today - DAY, activeReaders: 1 },
		]);
	});
});
