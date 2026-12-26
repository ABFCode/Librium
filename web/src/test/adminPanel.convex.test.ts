import { createHmac } from "node:crypto";
import betterAuthTest from "@convex-dev/better-auth/test";
import polarTest from "@convex-dev/polar/test";
import resendTest from "@convex-dev/resend/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { resend } from "../../convex/email";
import { r2 } from "../../convex/r2";
import schema from "../../convex/schema";

// The admin page's functions are public endpoints that read across accounts.
// The property that matters: only the confirmed ADMIN_EMAIL account gets
// anything out of any of them.

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const ADMIN = "owner@test.local";
const DAY = 24 * 60 * 60 * 1000;

const setup = () => {
	const t = convexTest(schema, modules);
	betterAuthTest.register(t);
	resendTest.register(t);
	return t;
};
type T = ReturnType<typeof setup>;

const as = (t: T, email: string, emailVerified = true) =>
	t.withIdentity({ subject: `auth-${email}`, email, emailVerified });

const createAuthRow = async (
	t: T,
	model: "user" | "session",
	data: Record<string, unknown>,
): Promise<string> => {
	const row = await t.run((ctx) =>
		ctx.runMutation(components.betterAuth.adapter.create, {
			input: { model, data },
		} as never),
	);
	return (row as { _id: string })._id;
};

const addAuthUser = (t: T, email: string, createdAt = 1) =>
	createAuthRow(t, "user", {
		email,
		name: email,
		emailVerified: true,
		createdAt,
		updatedAt: createdAt,
	});

const addSession = (t: T, userId: string, more: Record<string, unknown> = {}) =>
	createAuthRow(t, "session", {
		userId,
		token: crypto.randomUUID(),
		expiresAt: Date.now() + DAY,
		createdAt: 1,
		updatedAt: 1,
		...more,
	});

/** A signed-in person, with a token naming a session as real ones do. */
const signedIn = async (t: T, email: string) => {
	const id = await addAuthUser(t, email);
	const sessionId = await addSession(t, id);
	return { id, who: t.withIdentity({ subject: id, email, sessionId }) };
};

const post = async (t: T, path: string, body: object) => {
	const response = await t.fetch(`/api/auth${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: "http://localhost:3000",
		},
		body: JSON.stringify(body),
	});
	return { status: response.status, body: await response.json() };
};

const invite = (t: T, email: string, name = "") =>
	as(t, ADMIN).action(api.adminPanel.inviteAccount, { email, name });

const accounts = async (t: T) =>
	(await as(t, ADMIN).query(api.adminPanel.listAccounts, page)).page;
const accountOf = async (t: T, email: string) => {
	const account = (await accounts(t)).find((a) => a.email === email);
	if (!account) {
		throw new Error(`No account ${email}`);
	}
	return account;
};

type Mail = { to: string; subject: string; text: string };
let sent: Mail[] = [];
/** The link in the last email, which must be the only one in it. */
const lastToken = (page = "reset-password") => {
	const links = sent[sent.length - 1].text.match(/https?:\S+/g) ?? [];
	expect(links).toHaveLength(1);
	const link = new URL(links[0] ?? "");
	expect(link.origin + link.pathname).toBe(`http://localhost:3000/${page}`);
	return link.searchParams.get("token");
};

const page = { paginationOpts: { numItems: 10, cursor: null } };

const calls: Record<
	string,
	(
		who: ReturnType<typeof as> | T,
		id: string,
		noteId: Id<"accountNotes">,
		problemId: Id<"deviceProblems">,
	) => Promise<unknown>
> = {
	siteStatus: (who) => who.query(api.adminPanel.siteStatus),
	listAccounts: (who) => who.query(api.adminPanel.listAccounts, page),
	dailyReaders: (who) => who.query(api.adminPanel.dailyReaders),
	listEmails: (who) => who.query(api.adminPanel.listEmails, page),
	listActions: (who) => who.query(api.adminPanel.listActions, page),
	accountDetail: (who, id) => who.query(api.adminPanel.accountDetail, { id }),
	listProblems: (who) => who.query(api.adminPanel.listProblems),
	listReports: (who, _id, _noteId, problemId) =>
		who.query(api.adminPanel.listReports, { problemId }),
	setProblemFixed: (who, _id, _noteId, problemId) =>
		who.mutation(api.adminPanel.setProblemFixed, { problemId, isFixed: true }),
	deviceSpeed: (who) => who.query(api.adminPanel.deviceSpeed),
	setReportsFromAll: (who) =>
		who.mutation(api.adminPanel.setReportsFromAll, { isOn: true }),
	setStorageLimits: (who) =>
		who.mutation(api.adminPanel.setStorageLimits, {
			isOn: false,
			freeMb: 1,
			supporterMb: 1,
		}),
	setAccountLimit: (who, id) =>
		who.mutation(api.adminPanel.setAccountLimit, { id, mb: 1 }),
	cleanUpFiles: (who) => who.action(api.adminPanel.cleanUpFiles, {}),
	turnOffTwoStep: (who, id) =>
		who.mutation(api.adminPanel.turnOffTwoStep, { id }),
	signOutEverywhere: (who, id) =>
		who.mutation(api.adminPanel.signOutEverywhere, { id }),
	setSignupsOpen: (who) =>
		who.mutation(api.adminPanel.setSignupsOpen, { open: true }),
	inviteAccount: (who) =>
		who.action(api.adminPanel.inviteAccount, {
			email: "new@test.local",
			name: "",
		}),
	setFreeSupporter: (who, id) =>
		who.mutation(api.adminPanel.setFreeSupporter, { id, free: true }),
	setSuspended: (who, id) =>
		who.mutation(api.adminPanel.setSuspended, { id, suspended: true }),
	sendPasswordLink: (who, id) =>
		who.action(api.adminPanel.sendPasswordLink, { id }),
	serviceHealth: (who) => who.query(api.adminPanel.serviceHealth),
	addNote: (who, id) =>
		who.mutation(api.adminPanel.addNote, { id, text: "hello" }),
	deleteNote: (who, _id, noteId) =>
		who.mutation(api.adminPanel.deleteNote, { noteId }),
	sendTestEmail: (who) => who.action(api.adminPanel.sendTestEmail, {}),
	sendConfirmation: (who, id) =>
		who.action(api.adminPanel.sendConfirmation, { id }),
	deleteAccount: (who, id) =>
		who.mutation(api.adminPanel.deleteAccount, { id }),
};

beforeEach(() => {
	vi.stubEnv("ADMIN_EMAIL", ADMIN);
	vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
	vi.stubEnv("RESEND_API_KEY", "test");
	sent = [];
	// The queue stays real, so outcomes can be reported for what was "sent".
	vi.spyOn(resend, "sendEmail").mockImplementation((async (
		ctx: { runMutation: (ref: unknown, args: object) => Promise<string> },
		mail: Mail & { from: string },
	) => {
		sent.push(mail);
		const { from, to, subject } = mail;
		const emailId = await ctx.runMutation(
			components.resend.lib.createManualEmail,
			{ from, to, subject },
		);
		await ctx.runMutation(components.resend.lib.updateManualEmail, {
			emailId,
			status: "sent",
			resendId: `resend-${sent.length}`,
		});
		return emailId;
	}) as never);
	vi.spyOn(r2, "deleteObject").mockResolvedValue(undefined);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
	vi.restoreAllMocks();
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
		const id = await addAuthUser(t, "bob@test.local");
		const noteId = await t.run((ctx) =>
			ctx.db.insert("accountNotes", {
				externalId: id,
				text: "kept",
				createdAt: 1,
			}),
		);
		const problemId = await t.run((ctx) =>
			ctx.db.insert("deviceProblems", {
				key: "crash:x",
				kind: "crash",
				title: "x",
				count: 1,
				firstAt: 1,
				lastAt: 1,
				browsers: [],
				devices: [],
			}),
		);
		const refusal = /Only the site owner/;
		await expect(calls[name](t, id, noteId, problemId)).rejects.toThrow(
			refusal,
		);
		await expect(
			calls[name](as(t, "bob@test.local"), id, noteId, problemId),
		).rejects.toThrow(refusal);
		// Right address, never confirmed.
		await expect(
			calls[name](as(t, ADMIN, false), id, noteId, problemId),
		).rejects.toThrow(refusal);
		// No admin configured: nobody is one, whatever their address.
		vi.stubEnv("ADMIN_EMAIL", "");
		await expect(
			calls[name](as(t, ADMIN), id, noteId, problemId),
		).rejects.toThrow(refusal);
		await expect(calls[name](as(t, ""), id, noteId, problemId)).rejects.toThrow(
			refusal,
		);

		// And nothing happened.
		vi.stubEnv("ADMIN_EMAIL", ADMIN);
		expect(
			await t.run((ctx) => ctx.db.query("accountNotes").collect()),
		).toMatchObject([{ text: "kept" }]);
		for (const table of ["adminLog", "suspensions", "accountLimits"] as const) {
			expect(await t.run((ctx) => ctx.db.query(table).collect())).toEqual([]);
		}
		const [problem] = await t.run((ctx) =>
			ctx.db.query("deviceProblems").collect(),
		);
		expect(problem.fixedAt).toBeUndefined();
		expect(sent).toEqual([]);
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

	test("a token from an ended session no longer counts, even the owner's", async () => {
		const t = setup();
		const { id, who } = await signedIn(t, ADMIN);
		const owner = t.withIdentity({
			subject: id,
			email: ADMIN,
			emailVerified: true,
			sessionId: await addSession(t, id),
		});
		expect(await owner.query(api.adminPanel.access)).toBe("granted");
		await owner.mutation(api.adminPanel.signOutEverywhere, { id });
		expect(await owner.query(api.adminPanel.access)).toBe("none");
		await expect(owner.query(api.adminPanel.siteStatus)).rejects.toThrow(
			/Only the site owner/,
		);
		await expect(who.mutation(api.users.ensureViewer)).rejects.toThrow(
			/signed out/,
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
				lastActivityAt: 99,
				progressUpdatedAt: 77,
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
		await as(t, ADMIN).mutation(api.adminPanel.deleteAccount, {
			id: (await accountOf(t, "3@test.local")).id,
		});
		expect((await list(null, first.end)).emails).toEqual(["5", "4"]);
		await addAuthUser(t, "6@test.local", 6);
		expect((await list(null, first.end)).emails).toEqual(["6", "5", "4"]);
		expect((await list(first.end, second.end)).emails).toEqual(["2", "1"]);
	});

	test("the admin's own account can't be deleted or suspended", async () => {
		const t = setup();
		const id = await addAuthUser(t, ADMIN);
		const owner = as(t, ADMIN);
		await expect(
			owner.mutation(api.adminPanel.deleteAccount, { id }),
		).rejects.toThrow(/admin account/);
		await expect(
			owner.mutation(api.adminPanel.setSuspended, { id, suspended: true }),
		).rejects.toThrow(/admin account/);
	});

	test("importing a book is not reading it", async () => {
		const t = setup();
		const { who } = await signedIn(t, "bob@test.local");
		const { bookId } = await who.mutation(api.books.registerImport, {
			fileName: "b.epub",
			fileSize: 10,
			sectionCount: 3,
			contentHash: "0".repeat(64),
			metadata: { title: "T" },
		});
		const readers = () => as(t, ADMIN).query(api.adminPanel.dailyReaders);
		expect((await accountOf(t, "bob@test.local")).lastReadAt).toBeNull();
		expect(await readers()).toEqual([]);

		const today = Math.floor(Date.now() / DAY) * DAY;
		vi.useFakeTimers({ now: today + DAY - 5000, toFake: ["Date"] });
		for (const lastSectionIndex of [1, 2]) {
			const { serverTime } = await who.mutation(api.userBooks.updateProgress, {
				bookId,
				lastSectionIndex,
				deviceId: "device-one",
			});
			expect((await accountOf(t, "bob@test.local")).lastReadAt).toBe(
				serverTime,
			);
		}
		expect(await readers()).toEqual([{ day: today, activeReaders: 1 }]);
		// Seconds after midnight belongs to the new day only.
		vi.setSystemTime(today + DAY + 5000);
		await who.mutation(api.userBooks.updateProgress, {
			bookId,
			lastSectionIndex: 0,
			deviceId: "device-one",
		});
		expect(await readers()).toEqual([
			{ day: today, activeReaders: 1 },
			{ day: today + DAY, activeReaders: 1 },
		]);
	});
});

describe("invites", () => {
	test("refuse a taken or malformed address without leaving an account", async () => {
		const t = setup();
		await addAuthUser(t, "bob@test.local");
		await expect(invite(t, "Bob@test.local")).rejects.toThrow(/already has/);
		// The last three pass a simple check, but no link could be sent to them.
		for (const bad of ["nope", "sam@example.c", "a..b@test.local", "é@x.com"]) {
			await expect(invite(t, bad)).rejects.toThrow(/look like/);
		}
		expect(await accounts(t)).toHaveLength(1);
	});

	test("say so when the email couldn't be sent, and can be sent again", async () => {
		const t = setup();
		vi.mocked(resend.sendEmail).mockRejectedValueOnce(new Error("down"));
		expect(await invite(t, "sam@test.local")).toBe("failed");
		const { id, lastEmail } = await accountOf(t, "sam@test.local");
		expect(lastEmail).toBeNull();
		const again = () =>
			as(t, ADMIN).action(api.adminPanel.sendPasswordLink, { id });
		expect(await again()).toBe("sent");
		vi.stubEnv("RESEND_API_KEY", "");
		expect(await again()).toBe("emailNotSetUp");
		// Only what was really sent is on record.
		const log = await as(t, ADMIN).query(api.adminPanel.listActions, page);
		expect(log.page.map((entry) => entry.action)).toEqual([
			"inviteResent",
			"invited",
		]);
	});
});

describe("suspending", () => {
	const email = "bob@test.local";
	const password = "a-password";
	const suspend = (t: T, id: string, suspended: boolean) =>
		as(t, ADMIN).mutation(api.adminPanel.setSuspended, { id, suspended });
	const signUp = async (t: T, address: string): Promise<string> => {
		await as(t, ADMIN).mutation(api.adminPanel.setSignupsOpen, { open: true });
		const { body } = await post(t, "/sign-up/email", {
			name: "x",
			email: address,
			password,
		});
		return body.user.id;
	};
	const sessionOwners = (t: T) =>
		t.run(async (ctx) => {
			const { page: rows } = await ctx.runQuery(
				components.betterAuth.adapter.findMany,
				{ model: "session", paginationOpts: { numItems: 500, cursor: null } },
			);
			return (rows as { userId: string }[]).map((row) => row.userId);
		});

	test("ends every session, refuses new ones and writes, and lifting it undoes all of that", async () => {
		const t = setup();
		const signIn = () => post(t, "/sign-in/email", { email, password });
		const bobId = await signUp(t, email);
		const eveId = await signUp(t, "eve@test.local");
		// More than one batch of sessions.
		for (let i = 0; i < 130; i++) {
			await addSession(t, bobId);
		}
		const bob = t.withIdentity({
			subject: bobId,
			email,
			sessionId: await addSession(t, bobId),
		});
		const save = () =>
			bob.mutation(api.collections.createCollection, {
				name: "Shelf",
				clientKey: crypto.randomUUID(),
			});
		await save();

		await suspend(t, bobId, true);
		await suspend(t, bobId, true); // twice is harmless
		expect(await sessionOwners(t)).toEqual([eveId]);
		expect(await signIn()).toMatchObject({
			status: 403,
			body: { message: "This account is suspended." },
		});
		// A token from before the suspension: no writes, but the library must
		// not look empty, or the device could take that for the truth.
		await expect(save()).rejects.toThrow(/signed out/);
		await expect(bob.mutation(api.users.ensureViewer)).rejects.toThrow(
			/signed out/,
		);
		expect(await bob.query(api.collections.listByUser)).toHaveLength(1);

		await suspend(t, bobId, false);
		expect((await signIn()).status).toBe(200);
	});

	test("a wrong password never reveals the suspension", async () => {
		const t = setup();
		await suspend(t, await signUp(t, email), true);
		const { body } = await post(t, "/sign-in/email", {
			email,
			password: "wrong-password",
		});
		expect(JSON.stringify(body)).not.toMatch(/suspended/i);
	});
});

describe("what became of an email", () => {
	const report = (t: T, type: string, resendId: string, extra: object = {}) =>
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

	test("shows on the account and in the log, and outlives the email itself", async () => {
		const t = setup();
		const email = "typo@test.local";
		await invite(t, email);
		const { id } = await accountOf(t, email);
		const last = async () => (await accountOf(t, email)).lastEmail;
		expect(await last()).toMatchObject({
			kind: "invite",
			outcome: "sent",
			isProblem: false,
		});
		await report(t, "email.bounced", "resend-1", {
			bounce: {
				message: "No such mailbox",
				subType: "General",
				type: "Permanent",
			},
		});
		expect(await last()).toMatchObject({ outcome: "bounced", isProblem: true });

		await as(t, ADMIN).action(api.adminPanel.sendPasswordLink, { id });
		await report(t, "email.delivery_delayed", "resend-2");
		expect(await last()).toMatchObject({ outcome: "delayed" });
		await report(t, "email.delivered", "resend-2");
		await report(t, "email.complained", "resend-2");

		const outcomes = async () => {
			const log = await as(t, ADMIN).query(api.adminPanel.listEmails, page);
			const detail = await as(t, ADMIN).query(api.adminPanel.accountDetail, {
				id,
			});
			expect(log.page).toEqual(
				detail.emails.map((entry) => ({ ...entry, email })),
			);
			return log.page.map((entry) => entry.outcome);
		};
		expect(await outcomes()).toEqual(["spam", "bounced"]);

		// The component's copy has the address and the text. Ours has neither.
		await t.mutation(internal.email.deleteOldEmails);
		expect(await outcomes()).toEqual(["spam", "bounced"]);
		vi.useFakeTimers({ now: Date.now() + 8 * DAY, toFake: ["Date"] });
		await t.mutation(internal.email.deleteOldEmails);
		const { emailId } = await t.run(
			async (ctx) =>
				(await ctx.db.query("accountEmails").first()) ?? { emailId: "" },
		);
		expect(
			await t.run((ctx) => resend.status(ctx as never, emailId as never)),
		).toBeNull();
		expect(await outcomes()).toEqual(["spam", "bounced"]);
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
	const INVITE = "Your Librium account is ready";
	const RESET = "Reset your Librium password";
	const setPassword = async (t: T, token: string | null, newPassword = "pw") =>
		(
			await post(t, "/reset-password", {
				token,
				newPassword: `${newPassword}-long-enough`,
			})
		).body;
	const DEAD = { code: "INVALID_TOKEN" };

	test("an invite repeats until a password is chosen, and lasts a week each time", async () => {
		const t = setup();
		const email = "sam@test.local";
		await invite(t, email, "Sam");
		const { id } = await accountOf(t, email);
		const resend = () =>
			as(t, ADMIN).action(api.adminPanel.sendPasswordLink, { id });
		expect(sent[0]).toMatchObject({ to: email, subject: INVITE });
		expect(sent[0].text).toContain("Hi Sam,");
		const first = lastToken();
		expect((await accountOf(t, email)).isInvitePending).toBe(true);

		vi.useFakeTimers({ now: Date.now() + 8 * DAY, toFake: ["Date"] });
		expect(await setPassword(t, first)).toMatchObject(DEAD);
		await resend();
		expect(sent[1].subject).toBe(INVITE);
		vi.setSystemTime(Date.now() + 6 * DAY);
		expect(await setPassword(t, lastToken())).toEqual({ status: true });

		// They have a password now, so from here on it is a reset.
		expect((await accountOf(t, email)).isInvitePending).toBe(false);
		await resend();
		expect(sent[2].subject).toBe(RESET);
		expect(sent[2].text).toMatch(/^Someone asked/);
		expect(await setPassword(t, lastToken())).toEqual({ status: true });
	});

	test("choosing a password ends every other link and every session", async () => {
		const t = setup();
		const email = "sam@test.local";
		await invite(t, email);
		const { id } = await accountOf(t, email);
		const first = lastToken();
		await as(t, ADMIN).action(api.adminPanel.sendPasswordLink, { id });
		const second = lastToken();
		await addSession(t, id);
		expect(await setPassword(t, second)).toEqual({ status: true });
		expect(await setPassword(t, second)).toMatchObject(DEAD);
		expect(await setPassword(t, first)).toMatchObject(DEAD);
		const detail = await as(t, ADMIN).query(api.adminPanel.accountDetail, {
			id,
		});
		expect(detail.devices).toEqual([]);
	});
});

describe("confirming an email address", () => {
	const email = "sam@test.local";
	const password = "a-password";
	const signUp = async (t: T) => {
		await as(t, ADMIN).mutation(api.adminPanel.setSignupsOpen, { open: true });
		return await post(t, "/sign-up/email", { name: "Sam", email, password });
	};
	const signIn = (t: T) => post(t, "/sign-in/email", { email, password });
	const confirm = async (t: T, token: string | null) =>
		(await t.fetch(`/api/auth/verify-email?token=${token}`)).status;

	test("is asked for at sign-up, and unlocks signing in when required", async () => {
		vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "true");
		const t = setup();
		expect((await signUp(t)).body.token).toBeNull();
		expect(sent.map((mail) => mail.subject)).toEqual([
			"Confirm your Librium email",
		]);
		const first = lastToken("confirm-email");
		expect((await signIn(t)).body.code).toBe("EMAIL_NOT_VERIFIED");

		// The first link runs out, so the owner sends another.
		vi.useFakeTimers({ now: Date.now() + 2 * DAY, toFake: ["Date"] });
		expect(await confirm(t, first)).toBe(401);
		const { id, emailConfirmed } = await accountOf(t, email);
		expect(emailConfirmed).toBe(false);
		const resend = () =>
			as(t, ADMIN).action(api.adminPanel.sendConfirmation, { id });
		expect(await resend()).toBe("sent");
		expect(await confirm(t, lastToken("confirm-email"))).toBe(200);
		expect((await signIn(t)).status).toBe(200);
		await expect(resend()).rejects.toThrow(/already confirmed/);
	});

	test("choosing a password through an emailed link confirms it too", async () => {
		const t = setup();
		expect((await signUp(t)).body.token).toBeTruthy();
		const { id } = await accountOf(t, email);
		await as(t, ADMIN).action(api.adminPanel.sendPasswordLink, { id });
		await post(t, "/reset-password", {
			token: lastToken(),
			newPassword: "another-password",
		});
		expect((await accountOf(t, email)).emailConfirmed).toBe(true);
	});

	test("comes before paying, which finds customers by address", async () => {
		const t = setup();
		const { body } = await signUp(t);
		const sam = t.withIdentity({ subject: body.user.id, email });
		await sam.mutation(api.users.ensureViewer);
		await expect(sam.query(internal.billing.viewerBillingInfo)).rejects.toThrow(
			/Confirm your email/,
		);
		await confirm(t, lastToken("confirm-email"));
		expect(await sam.query(internal.billing.viewerBillingInfo)).toMatchObject({
			email,
		});
	});
});

describe("storage limits", () => {
	const MB = 1024 * 1024;
	const start = async () => {
		vi.stubEnv("QUOTA_ENFORCED", "1");
		vi.stubEnv("FREE_QUOTA_MB", "10");
		const t = setup();
		const { id, who } = await signedIn(t, "bob@test.local");
		await who.mutation(api.users.ensureViewer);
		let hash = 0;
		return {
			t,
			id,
			owner: as(t, ADMIN),
			storage: () => who.query(api.quota.getStorage),
			/** Imports and uploads a book, or says it was refused. */
			add: async (mb: number) => {
				try {
					const { bookId } = await who.mutation(api.books.registerImport, {
						fileName: "b.epub",
						fileSize: mb * MB,
						sectionCount: 1,
						contentHash: String(++hash).padStart(64, "0"),
						metadata: { title: "T" },
					});
					const result = await who.mutation(internal.books.attachVerified, {
						bookId,
						kind: "epub",
						verifiedSize: mb * MB,
					});
					return result.ok ? "added" : "refused";
				} catch {
					return "refused";
				}
			},
		};
	};

	test("the page takes over from the environment, and changes nothing else", async () => {
		const { t, owner, add, storage } = await start();
		const signups = await t.query(api.config.signupEnabled);
		expect(await add(8)).toBe("added");
		const set = (isOn: boolean, freeMb: number) =>
			owner.mutation(api.adminPanel.setStorageLimits, {
				isOn,
				freeMb,
				supporterMb: 500,
			});
		await set(true, 5);
		// Over the new limit: every book stays, nothing more fits.
		expect(await add(1)).toBe("refused");
		expect(await storage()).toMatchObject({
			usedBytes: 8 * MB,
			limitBytes: 5 * MB,
			freeLimitBytes: 5 * MB,
			supporterLimitBytes: 500 * MB,
		});
		await set(true, 20);
		expect(await add(1)).toBe("added");
		await set(false, 5);
		expect(await add(100)).toBe("added");
		expect(await storage()).toMatchObject({
			enforced: false,
			limitBytes: null,
		});
		expect(await t.query(api.config.signupEnabled)).toBe(signups);
	});

	test("one account's own limit beats its plan's until it is taken back", async () => {
		const { id, owner, add, storage } = await start();
		const own = (mb: number | null) =>
			owner.mutation(api.adminPanel.setAccountLimit, { id, mb });
		expect(await add(30)).toBe("refused");
		await own(40);
		expect(await add(30)).toBe("added");
		// Also when the plan would give more.
		await owner.mutation(api.adminPanel.setFreeSupporter, { id, free: true });
		expect((await storage())?.limitBytes).toBe(40 * MB);
		await own(0);
		expect(await add(1)).toBe("refused");
		await own(null);
		await own(null); // twice is harmless
		expect((await storage())?.limitBytes).toBe(10 * 1024 * MB);
		const detail = await owner.query(api.adminPanel.accountDetail, { id });
		expect(detail.account).toMatchObject({ hasOwnLimit: false });
		expect(detail.actions.map((entry) => entry.action)).toEqual([
			"accountLimitCleared",
			"accountLimitSet",
			"supporterGiven",
			"accountLimitSet",
		]);
	});

	test("refuses a size that can't be meant, and forgets a deleted account's", async () => {
		const { t, id, owner } = await start();
		for (const mb of [-1, 0.5, Number.NaN, 1e12]) {
			await expect(
				owner.mutation(api.adminPanel.setAccountLimit, { id, mb }),
			).rejects.toThrow();
		}
		await owner.mutation(api.adminPanel.setAccountLimit, { id, mb: 5 });
		await owner.mutation(api.adminPanel.deleteAccount, { id });
		expect(
			await t.run((ctx) => ctx.db.query("accountLimits").collect()),
		).toEqual([]);
	});
});

describe("free Supporter", () => {
	const MB = 1024 * 1024;
	const give = async (t: T, email: string, free: boolean) =>
		as(t, ADMIN).mutation(api.adminPanel.setFreeSupporter, {
			id: (await accountOf(t, email)).id,
			free,
		});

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
		expect(await accountOf(t, "bob@test.local")).toMatchObject({
			bookCount: 1,
			hasFreeSupporter: false,
		});
		await expect(add(bob)).rejects.toThrow();
	});

	test("works for someone invited who hasn't signed in", async () => {
		const t = setup();
		await addAuthUser(t, "invited@test.local");
		await give(t, "invited@test.local", true);
		expect(await accountOf(t, "invited@test.local")).toMatchObject({
			hasSignedIn: false,
			plan: "supporter",
			hasFreeSupporter: true,
			hasPaidSupporter: false,
		});
	});

	test("refuses an account that is gone", async () => {
		const t = setup();
		await expect(
			as(t, ADMIN).mutation(api.adminPanel.setFreeSupporter, {
				id: "nobody",
				free: true,
			}),
		).rejects.toThrow(/no longer exists/);
	});
});

describe("deleting an account", () => {
	test("ends access and frees the address at once, then empties the library in batches", async () => {
		vi.useFakeTimers();
		const t = setup();
		const email = "bob@test.local";
		const { id, who } = await signedIn(t, email);
		const eve = await signedIn(t, "eve@test.local");
		await eve.who.mutation(api.users.ensureViewer);
		await who.mutation(api.users.ensureViewer);
		const owner = as(t, ADMIN);
		await owner.mutation(api.adminPanel.setFreeSupporter, { id, free: true });
		await owner.action(api.adminPanel.sendPasswordLink, { id });
		// More books and history than one batch holds.
		await t.run(async (ctx) => {
			const user = await ctx.db
				.query("users")
				.withIndex("by_external_id", (q) =>
					q.eq("authProvider", "better-auth").eq("externalId", id),
				)
				.unique();
			if (!user) throw new Error("no user");
			for (let i = 0; i < 120; i++) {
				const bookId = await ctx.db.insert("books", {
					ownerId: user._id,
					title: "x",
					createdAt: 1,
					updatedAt: 1,
				});
				for (let n = 0; n < 10; n++) {
					await ctx.db.insert("progressHistory", {
						userId: user._id,
						bookId,
						sectionIndex: n,
						progressServerTime: 1,
						recordedAt: n,
						cause: "reading",
					});
				}
			}
		});

		await owner.mutation(api.adminPanel.deleteAccount, { id });
		// A device that was signed in can't bring any of it back.
		await expect(who.mutation(api.users.ensureViewer)).rejects.toThrow(
			/signed out/,
		);
		// Someone new can have the address, before the clean-up is done.
		const newId = await addAuthUser(t, email);
		await t
			.withIdentity({ subject: newId, email })
			.mutation(api.users.ensureViewer);
		await t.finishAllScheduledFunctions(vi.runAllTimers);

		expect(r2.deleteObject).toHaveBeenCalledTimes(240);
		const left = await t.run(async (ctx) => ({
			users: (await ctx.db.query("users").collect()).map((u) => u.externalId),
			books: (await ctx.db.query("books").collect()).length,
			history: (await ctx.db.query("progressHistory").collect()).length,
			grants: (await ctx.db.query("supporterGrants").collect()).length,
			emails: (await ctx.db.query("accountEmails").collect()).length,
			log: JSON.stringify(await ctx.db.query("adminLog").collect()),
		}));
		expect(left).toMatchObject({ books: 0, history: 0, grants: 0, emails: 0 });
		expect(left.users.sort()).toEqual([eve.id, newId].sort());
		expect(left.log).toContain("deleted");
		expect(left.log).not.toContain("bob");
	});
});

describe("activity and devices", () => {
	test("records what changed, once", async () => {
		const t = setup();
		const owner = as(t, ADMIN);
		await invite(t, "sam@test.local");
		const { id } = await accountOf(t, "sam@test.local");
		for (const free of [true, true, false, false]) {
			await owner.mutation(api.adminPanel.setFreeSupporter, { id, free });
		}
		for (const suspended of [true, true, false, false]) {
			await owner.mutation(api.adminPanel.setSuspended, { id, suspended });
		}
		const log = await owner.query(api.adminPanel.listActions, page);
		expect(log.page.map((entry) => entry.action)).toEqual([
			"unsuspended",
			"suspended",
			"supporterRemoved",
			"supporterGiven",
			"invited",
		]);
	});

	test("lists devices by plain name, without the address they came from", async () => {
		const t = setup();
		// Plenty of other people's sessions come first.
		const other = await addAuthUser(t, "eve@test.local");
		for (let i = 0; i < 210; i++) {
			await addSession(t, other);
		}
		const id = await addAuthUser(t, "bob@test.local");
		const from = { ipAddress: "203.0.113.9" };
		await addSession(t, id, {
			...from,
			userAgent:
				"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
			updatedAt: 1,
		});
		await addSession(t, id, {
			...from,
			userAgent:
				"Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
			updatedAt: 2,
		});
		await addSession(t, id, { updatedAt: 3, expiresAt: Date.now() - 1 });
		const detail = () =>
			as(t, ADMIN).query(api.adminPanel.accountDetail, { id });
		expect((await detail()).devices.map((device) => device.name)).toEqual([
			"Safari on iPhone",
			"Chrome on Windows",
		]);
		expect(JSON.stringify(await detail())).not.toMatch(/203\.0|Mozilla/);
	});
});

describe("looking after accounts and the service", () => {
	test("notes and a suspension's reason stay with the account, and go with it", async () => {
		vi.useFakeTimers();
		const t = setup();
		const owner = as(t, ADMIN);
		const id = await addAuthUser(t, "bob@test.local");
		const notes = async () =>
			(await owner.query(api.adminPanel.accountDetail, { id })).notes;
		await owner.mutation(api.adminPanel.addNote, { id, text: "  Asked.  " });
		await owner.mutation(api.adminPanel.addNote, { id, text: "Answered." });
		await expect(
			owner.mutation(api.adminPanel.addNote, { id, text: "  " }),
		).rejects.toThrow(/Write something/);
		const [answered, asked] = await notes();
		expect([answered.text, asked.text]).toEqual(["Answered.", "Asked."]);
		await owner.mutation(api.adminPanel.deleteNote, { noteId: asked.id });
		await owner.mutation(api.adminPanel.deleteNote, { noteId: asked.id });
		expect(await notes()).toHaveLength(1);

		await owner.mutation(api.adminPanel.setSuspended, {
			id,
			suspended: true,
			reason: "Sharing the login",
		});
		expect(await accountOf(t, "bob@test.local")).toMatchObject({
			isSuspended: true,
			suspendedReason: "Sharing the login",
		});
		await owner.mutation(api.adminPanel.deleteAccount, { id });
		await t.finishAllScheduledFunctions(vi.runAllTimers);
		for (const table of ["accountNotes", "suspensions"] as const) {
			expect(await t.run((ctx) => ctx.db.query(table).collect())).toEqual([]);
		}
	});

	test("an upload counts as stuck after a day without its file", async () => {
		const t = setup();
		const { id, who } = await signedIn(t, "bob@test.local");
		await who.mutation(api.users.ensureViewer);
		await t.run(async (ctx) => {
			const user = await ctx.db
				.query("users")
				.withIndex("by_external_id", (q) =>
					q.eq("authProvider", "better-auth").eq("externalId", id),
				)
				.unique();
			if (!user) throw new Error("no user");
			const book = { ownerId: user._id, title: "x", updatedAt: 1 };
			const old = Date.now() - 2 * DAY;
			await ctx.db.insert("books", { ...book, createdAt: old });
			await ctx.db.insert("books", { ...book, createdAt: Date.now() });
			await ctx.db.insert("books", { ...book, createdAt: old, epubKey: "k" });
		});
		expect(await accountOf(t, "bob@test.local")).toMatchObject({
			bookCount: 3,
			stuckUploads: 1,
		});
		expect(
			await as(t, ADMIN).query(api.adminPanel.serviceHealth),
		).toMatchObject({ stuckUploads: 1 });
	});

	test("the daily jobs report when they finish, and the sweep measures storage", async () => {
		const t = setup();
		const health = () => as(t, ADMIN).query(api.adminPanel.serviceHealth);
		expect(await health()).toEqual({
			storage: [],
			jobs: [],
			stuckUploads: 0,
		});
		const file = (key: string, size: number) => ({
			key,
			size,
			lastModified: "2026-01-01T00:00:00Z",
		});
		vi.spyOn(r2, "listMetadata").mockImplementation((async (
			_ctx: unknown,
			_limit: number,
			cursor: string | null,
		) =>
			cursor
				? { page: [file("other/file", 7)], isDone: true, continueCursor: "" }
				: {
						page: [file("books/gone/book.epub", 100), file("backup", 5)],
						isDone: false,
						continueCursor: "2",
					}) as never);
		await t.action(internal.maintenance.sweepOrphanedObjects);
		await t.action(internal.maintenance.sweepOrphanedObjects); // same day
		await t.mutation(internal.email.deleteOldEmails);
		const { storage, jobs } = await health();
		expect(storage).toEqual([
			{
				day: Math.floor(Date.now() / DAY) * DAY,
				bytes: 12,
				coverBytes: 0,
				files: 2,
			},
		]);
		expect(jobs).toMatchObject([
			{ name: "files", note: "Removed 1 leftover file" },
			{ name: "emails" },
		]);
	});

	test("shows every subscription someone had, and owns up when it can't look", async () => {
		vi.stubEnv("POLAR_ORGANIZATION_TOKEN", "test");
		const t = setup();
		const { id, who } = await signedIn(t, "bob@test.local");
		const userId = await who.mutation(api.users.ensureViewer);
		const history = async () =>
			(await as(t, ADMIN).query(api.adminPanel.accountDetail, { id }))
				.subscriptions;
		expect(await history()).toBeNull();
		expect(await accountOf(t, "bob@test.local")).toMatchObject({
			isBillingUnknown: true,
		});

		polarTest.register(t);
		expect(await history()).toEqual([]);
		const subscribe = (
			subscriptionId: string,
			startedAt: string,
			more: object,
		) =>
			t.run((ctx) =>
				ctx.runMutation(components.polar.lib.createSubscription, {
					subscription: {
						id: subscriptionId,
						customerId: "cus_1",
						createdAt: startedAt,
						startedAt,
						modifiedAt: null,
						amount: 2000,
						currency: "usd",
						recurringInterval: "year",
						status: "active",
						currentPeriodStart: startedAt,
						currentPeriodEnd: "2099-01-01T00:00:00Z",
						cancelAtPeriodEnd: false,
						endedAt: null,
						productId: "prod_1",
						checkoutId: null,
						metadata: {},
						...more,
					},
				} as never),
			);
		await t.run((ctx) =>
			ctx.runMutation(components.polar.lib.insertCustomer, {
				id: "cus_1",
				userId,
			}),
		);
		await subscribe("old", "2025-01-01T00:00:00Z", {
			status: "canceled",
			endedAt: "2026-01-01T00:00:00Z",
		});
		await subscribe("new", "2026-02-01T00:00:00Z", {});
		expect(await history()).toMatchObject([
			{ id: "new", status: "active", customerId: "cus_1", amountCents: 2000 },
			{ id: "old", status: "canceled" },
		]);
	});

	test("the owner can send themselves a test email", async () => {
		const t = setup();
		const send = () => as(t, ADMIN).action(api.adminPanel.sendTestEmail, {});
		expect(await send()).toBe("sent");
		expect(sent).toMatchObject([
			{ to: ADMIN, subject: "Librium can send email" },
		]);
		vi.mocked(resend.sendEmail).mockRejectedValueOnce(new Error("down"));
		expect(await send()).toBe("failed");
	});

	test("signing up is on record, also for those who came before the record", async () => {
		const t = setup();
		await as(t, ADMIN).mutation(api.adminPanel.setSignupsOpen, { open: true });
		await addAuthUser(t, "early@test.local", 5);
		await invite(t, "invited@test.local");
		await post(t, "/sign-up/email", {
			name: "x",
			email: "new@test.local",
			password: "a-password",
		});
		await t.mutation(internal.adminLog.backfillJoined, {});
		await t.mutation(internal.adminLog.backfillJoined, {}); // twice is harmless
		const entries = async () => {
			const log = await as(t, ADMIN).query(api.adminPanel.listActions, page);
			return log.page.map((entry) => `${entry.action} ${entry.email}`);
		};
		expect(await entries()).toEqual([
			"joined new@test.local",
			"invited invited@test.local",
			"signupsOpened null",
			"joined early@test.local",
		]);
		await as(t, ADMIN).mutation(api.adminPanel.deleteAccount, {
			id: (await accountOf(t, "new@test.local")).id,
		});
		expect(await entries()).toContain("joined null");
	});
});
