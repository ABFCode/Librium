import betterAuthTest from "@convex-dev/better-auth/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components } from "../../convex/_generated/api";
import schema from "../../convex/schema";

// The admin page's functions are public endpoints that read across accounts.
// The property that matters: only the confirmed ADMIN_EMAIL account gets
// anything out of any of them.

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const ADMIN = "owner@test.local";

const setup = () => {
	const t = convexTest(schema, modules);
	betterAuthTest.register(t);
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
	setSignupsOpen: (who) =>
		who.mutation(api.adminPanel.setSignupsOpen, { open: true }),
	inviteAccount: (who) =>
		who.action(api.adminPanel.inviteAccount, {
			email: "new@test.local",
			name: "",
		}),
	sendPasswordLink: (who) =>
		who.action(api.adminPanel.sendPasswordLink, { email: "bob@test.local" }),
	deleteAccount: (who) =>
		who.action(api.adminPanel.deleteAccount, { email: "bob@test.local" }),
};

beforeEach(() => vi.stubEnv("ADMIN_EMAIL", ADMIN));
afterEach(() => vi.unstubAllEnvs());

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
