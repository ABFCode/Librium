import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { buildFixtureEpub } from "./fixtureEpub";

// Runs after every other spec (see playwright.config.ts): it closes sign-ups
// for the whole backend, which the others need open.

const password = "e2e-password-123";
const stamp = Date.now();
const admin = `e2e-owner-${stamp}@test.local`;
const reader = `e2e-reader-${stamp}@test.local`;
const invited = `e2e-invited-${stamp}@test.local`;

const convex = (...args: string[]) =>
	execFileSync("pnpm", ["exec", "convex", ...args], {
		env: { ...process.env, CONVEX_AGENT_MODE: "anonymous" },
		stdio: "pipe",
	});

const signUp = async (page: Page, email: string) => {
	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Someone");
	await page.getByPlaceholder("Email").fill(email);
	await page.getByPlaceholder("Password").fill(password);
	await page.getByRole("button", { name: "Create account" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });
};

const account = (page: Page, email: string) =>
	page.getByRole("region", { name: "Accounts" }).locator("tr", {
		hasText: email,
	});

// Without this a wrong click waits for the whole test timeout.
test.use({ actionTimeout: 15_000 });

test.beforeAll(() => {
	// This changes backend settings, so never let it reach a real deployment.
	expect(readFileSync(".env.local", "utf8")).toMatch(
		/VITE_CONVEX_URL=http:\/\/127\.0\.0\.1/,
	);
	convex("env", "set", "ADMIN_EMAIL", admin);
	// An interrupted earlier run can leave them closed.
	convex(
		"run",
		"adminPanel:setSignupsOpen",
		JSON.stringify({ open: true }),
		"--identity",
		JSON.stringify({
			subject: "e2e-setup",
			issuer: "e2e",
			email: admin,
			emailVerified: true,
		}),
	);
});

test("the owner runs the site from the admin page and nobody else can", async ({
	page: owner,
	browser,
}) => {
	test.setTimeout(120_000);
	const readerPage = await (await browser.newContext()).newPage();
	readerPage.setDefaultTimeout(15_000);
	await signUp(readerPage, reader);
	await readerPage.goto("/import");
	await readerPage.locator('input[type="file"][accept*="epub"]').setInputFiles({
		name: "admin-fixture.epub",
		mimeType: "application/epub+zip",
		buffer: Buffer.from(buildFixtureEpub("Admin Fixture")),
	});
	await expect(readerPage.locator(".import-item")).toHaveAttribute(
		"data-status",
		"done",
		{
			timeout: 30_000,
		},
	);
	await expect(
		readerPage.getByRole("link", { name: "Admin", exact: true }),
	).toHaveCount(0);
	await readerPage.goto("/admin");
	await expect(
		readerPage.getByText("This page is only for the site owner."),
	).toBeVisible();

	// The owner's address alone isn't enough until it is confirmed.
	await signUp(owner, admin);
	await owner.getByRole("link", { name: "Admin" }).click();
	await expect(owner.getByText("Confirm your email first")).toBeVisible();
	convex(
		"run",
		"--component",
		"betterAuth",
		"adapter:updateOne",
		JSON.stringify({
			input: {
				model: "user",
				where: [{ field: "email", value: admin }],
				update: { emailVerified: true },
			},
		}),
	);
	await owner.reload();
	const tab = (name: string) =>
		owner
			.getByRole("navigation", { name: "Admin" })
			.getByRole("link", { name })
			.click();
	await expect(owner.getByText("Needs attention")).toBeVisible();
	await expect(
		owner.getByRole("slider", { name: "New accounts" }),
	).toHaveAttribute("aria-valuetext", /[1-9]\d* accounts?$/);
	await tab("Accounts");
	await expect(
		owner
			.getByRole("navigation", { name: "Admin" })
			.locator('[aria-current="page"]'),
	).toHaveText(["Accounts"]);
	await expect(account(owner, admin)).toContainText("You");
	await expect(account(owner, reader)).toContainText("1 book");
	const openMenu = (email: string) =>
		account(owner, email)
			.getByRole("button", { name: /^Actions for/ })
			.click();
	await openMenu(admin);
	await expect(
		owner.getByRole("button", { name: "Send password link…" }),
	).toBeVisible();
	await expect(
		owner.getByRole("button", { name: "Delete account…" }),
	).toHaveCount(0);
	await owner.keyboard.press("Escape");

	// Closing sign-ups is enforced by the server, not just hidden.
	const siteUrl = /VITE_CONVEX_SITE_URL=(\S+)/.exec(
		readFileSync(".env.local", "utf8"),
	)?.[1];
	const trySignUp = async () => {
		const response = await owner.request.post(
			`${siteUrl}/api/auth/sign-up/email`,
			{
				headers: { origin: "http://localhost:3000" },
				data: { name: "x", email: `late-${stamp}@test.local`, password: "x" },
			},
		);
		return (await response.json()).code;
	};
	await tab("Settings");
	const signUps = owner.getByRole("switch", { name: "Sign-ups" });
	await signUps.click();
	await expect(owner.getByRole("status")).toHaveText("Sign-ups are closed.");
	expect(await trySignUp()).toBe("EMAIL_PASSWORD_SIGN_UP_DISABLED");

	// Inviting still works while they are closed.
	await tab("Accounts");
	// The list spans several requests, and stays right while it changes.
	const counted = owner.getByText(/^[\d,]+ accounts?$/);
	const everyoneCount = async () =>
		Number((await counted.innerText()).replace(/\D/g, ""));
	const expectEveryoneOnce = async (expected: number) => {
		await expect.poll(everyoneCount).toBe(expected);
		const showMore = owner.getByRole("button", { name: /^Show more/ });
		while (await showMore.isVisible()) {
			await showMore.click();
		}
		const emails = await owner
			.getByRole("region", { name: "Accounts" })
			.locator("tbody tr a")
			.allInnerTexts();
		expect(new Set(emails).size).toBe(expected);
	};
	const everyone = await everyoneCount();
	await owner.getByRole("button", { name: "Invite someone" }).click();
	await owner.getByLabel("Their name").fill("Sam Lee");
	await owner.getByLabel("Their email").fill(invited);
	await owner.getByRole("button", { name: "Invite", exact: true }).click();
	await expect(account(owner, invited)).toContainText("Never signed in");
	await expect(account(owner, invited)).toContainText("Sam Lee");
	await expectEveryoneOnce(everyone + 1);
	await openMenu(invited);
	// Closing the question with the keyboard returns to the same row.
	const menuButton = account(owner, invited).getByRole("button", {
		name: /^Actions for/,
	});
	await owner.getByRole("button", { name: "Send invite again…" }).click();
	await owner.keyboard.press("Escape");
	await expect(menuButton).toBeFocused();
	await openMenu(invited);
	await owner.getByRole("button", { name: "Send invite again…" }).click();
	await owner.getByRole("button", { name: "Send invite", exact: true }).click();
	// Email isn't set up on this backend, and the page says so.
	await expect(owner.getByRole("status")).toHaveText(/nothing was sent/);

	// The emailed link works once. No mail is sent here, so read its token.
	const [, token] =
		/reset-password:([\w-]+)/.exec(
			convex(
				"run",
				"--component",
				"betterAuth",
				"adapter:findMany",
				JSON.stringify({
					model: "verification",
					sortBy: { field: "createdAt", direction: "desc" },
					paginationOpts: { numItems: 1, cursor: null },
				}),
			).toString(),
		) ?? [];
	const invitedPage = await (await browser.newContext()).newPage();
	invitedPage.setDefaultTimeout(15_000);
	const choosePassword = async () => {
		await invitedPage.goto(`/reset-password?token=${token}`);
		await invitedPage.getByPlaceholder("New password").fill(password);
		await invitedPage.getByRole("button", { name: "Set new password" }).click();
	};
	await choosePassword();
	await invitedPage.waitForURL("**/sign-in");
	await choosePassword();
	await expect(
		invitedPage.getByRole("link", { name: "Request a new link" }),
	).toBeVisible();
	await invitedPage.goto("/sign-in");
	await invitedPage.getByPlaceholder("Email").fill(invited);
	await invitedPage.getByPlaceholder("Password").fill(password);
	await invitedPage.getByRole("button", { name: "Sign in" }).click();
	await invitedPage.waitForURL("**/library");
	await openMenu(invited);
	await expect(
		owner.getByRole("button", { name: "Send password link…" }),
	).toBeVisible();
	await owner.keyboard.press("Escape");

	// Free Supporter reaches the person's own storage page.
	await openMenu(reader);
	await owner.getByRole("button", { name: "Give free Supporter" }).click();
	await expect(account(owner, reader)).toContainText("Free Supporter");

	await readerPage.goto("/library");
	await readerPage.getByRole("button", { name: "Your account" }).click();
	await readerPage.getByRole("button", { name: "Account & storage" }).click();
	await expect(readerPage.getByText(/was given to you for free/)).toBeVisible();
	await openMenu(reader);
	await owner.getByRole("button", { name: "Remove free Supporter…" }).click();
	await owner
		.getByRole("dialog")
		.getByRole("button", { name: "Remove", exact: true })
		.click();
	await expect(account(owner, reader)).not.toContainText("Free Supporter");
	await expect(readerPage.getByText(/was given to you for free/)).toHaveCount(
		0,
	);

	await tab("Settings");
	await signUps.click();
	await owner
		.getByRole("dialog")
		.getByRole("button", { name: "Open sign-ups" })
		.click();
	await expect(owner.getByRole("status")).toHaveText("Sign-ups are open.");
	expect(await trySignUp()).toBe("PASSWORD_TOO_SHORT");

	// Search and filters narrow the list.
	await tab("Accounts");
	const search = owner.getByLabel("Search accounts");
	await search.fill("sam LEE");
	await expect(account(owner, invited)).toBeVisible();
	await expect(account(owner, reader)).toHaveCount(0);
	await search.fill(reader.toUpperCase());
	await expect(account(owner, reader)).toBeVisible();
	const showSuspended = owner.getByRole("button", {
		name: /^Suspended/,
	});
	// A filter that would show nobody isn't offered.
	await expect(showSuspended).toHaveCount(0);
	await search.fill(`nobody-${stamp}`);
	await expect(owner.getByText("No accounts match.")).toBeVisible();

	// Several at once, and the owner's own account is left out of a suspension.
	await search.fill(String(stamp));
	await owner.getByLabel("Select all shown").check();
	await expect(owner.getByText("3 accounts selected")).toBeVisible();
	await expect(
		owner.getByRole("button", { name: "Suspend (2)" }),
	).toBeVisible();
	await owner.getByRole("button", { name: "Give free Supporter (3)" }).click();
	await owner
		.getByRole("dialog")
		.getByRole("button", { name: "Give free Supporter" })
		.click();
	await expect(owner.getByRole("status")).toHaveText(
		"Give free Supporter: done for 3 accounts.",
	);
	await expect(account(owner, invited)).toContainText("Free Supporter");
	await search.fill(reader);

	// Storage limits, for everyone and for one person. Off again afterwards.
	const saveLimits = async (isOn: boolean) => {
		await tab("Storage");
		const limits = owner.getByRole("switch", { name: "Storage limits" });
		if ((await limits.getAttribute("aria-checked")) !== String(isOn)) {
			await limits.click();
		}
		if (isOn) {
			// Never what is saved already, or there is nothing to save.
			const amount = owner.getByLabel("Free accounts, amount");
			const current = await amount.inputValue();
			await amount.fill(current === "300" ? "301" : "300");
		}
		await owner.getByRole("button", { name: "Save limits" }).click();
		if (!isOn) {
			await owner
				.getByRole("dialog")
				.getByRole("button", { name: "Turn off" })
				.click();
		}
		await expect(owner.getByRole("status")).toHaveText(
			isOn ? "Storage limits saved." : "Storage limits are off.",
		);
	};
	await saveLimits(true);
	await owner.getByRole("button", { name: "Run now" }).click();
	await expect(owner.getByRole("status")).toHaveText(
		/Nothing to clean up|Removed/,
	);
	await tab("Accounts");
	await search.fill(reader);
	await openMenu(reader);
	await owner.getByRole("button", { name: "Change storage limit…" }).click();
	const limitDialog = owner.getByRole("dialog");
	await limitDialog.getByLabel("Limit, amount").fill("3");
	await limitDialog.getByLabel("Limit, unit").selectOption("GB");
	await limitDialog.getByRole("button", { name: "Save" }).click();
	await expect(account(owner, reader)).toContainText("of 3.0 GB");
	await saveLimits(false);
	await tab("Accounts");
	await search.fill(reader);

	// Suspending locks them out and keeps their books.
	const signInAsReader = async () => {
		await readerPage.getByPlaceholder("Email").fill(reader);
		await readerPage.getByPlaceholder("Password").fill(password);
		await readerPage.getByRole("button", { name: "Sign in" }).click();
	};
	await openMenu(reader);
	await owner.getByRole("button", { name: "Suspend account…" }).click();
	const suspendDialog = owner.getByRole("dialog");
	await suspendDialog.getByLabel("Reason").fill("Sharing the login");
	await suspendDialog
		.getByRole("button", { name: "Suspend", exact: true })
		.click();
	await expect(owner.getByRole("status")).toHaveText(`Suspended ${reader}.`);
	await showSuspended.click();
	await expect(account(owner, reader)).toBeVisible();
	await readerPage.reload();
	await readerPage.waitForURL("**/sign-in");
	await signInAsReader();
	await expect(
		readerPage.getByText("This account is suspended."),
	).toBeVisible();
	await openMenu(reader);
	await owner.getByRole("button", { name: "Lift suspension" }).click();
	await expect(owner.getByRole("status")).toHaveText(
		`${reader} can sign in again.`,
	);
	await signInAsReader();
	await readerPage.waitForURL("**/library");
	await expect(readerPage.getByText("Admin Fixture").first()).toBeVisible();
	await owner.getByRole("button", { name: "Everyone" }).click();

	// One account's own page: devices, and what was done to it.
	await account(owner, reader).getByRole("link", { name: reader }).click();
	await expect(owner.getByRole("region", { name: "Sign-in" })).toContainText(
		/Chrome|Chromium/,
	);
	await expect(owner.getByRole("region", { name: "History" })).toContainText(
		"Suspended",
	);
	await owner.getByLabel("New note").fill("Asked about sync.");
	await owner.getByRole("button", { name: "Add note" }).click();
	await expect(
		owner.getByRole("listitem").filter({ hasText: "Asked about sync." }),
	).toBeVisible();
	await owner.getByRole("button", { name: "Sign out everywhere…" }).click();
	await owner
		.getByRole("dialog")
		.getByRole("button", { name: "Sign out", exact: true })
		.click();
	await expect(owner.getByText("Not signed in anywhere.")).toBeVisible();
	await tab("Activity");
	await expect(
		owner.getByText(`You signed ${reader} out everywhere`),
	).toBeVisible();

	// A fault on the owner's own device ends up under Errors, once however often.
	await owner.evaluate(
		(title) => {
			for (let i = 0; i < 2; i++) {
				window.dispatchEvent(
					new ErrorEvent("error", { error: new TypeError(title) }),
				);
			}
		},
		`Fault ${"x".repeat(stamp % 9)}y`,
	);
	await tab("Errors");
	const fault = owner
		.getByRole("region", { name: "Problems" })
		.getByRole("listitem")
		.filter({ hasText: `TypeError: Fault ${"x".repeat(stamp % 9)}y` });
	await expect(fault).toContainText(/on Linux/, { timeout: 20_000 });
	await fault.getByRole("button", { name: /TypeError/ }).click();
	await expect(fault.getByRole("link", { name: admin })).toBeVisible();
	await expect(fault).toContainText("Connected");
	await fault.getByRole("button", { name: "Mark as fixed" }).click();
	await expect(fault).toHaveCount(0);
	await expect(owner.getByRole("region", { name: "By browser" })).toBeVisible();
	await tab("Accounts");

	// Going back from an account finds the same list.
	await search.fill(reader);
	await owner.getByRole("button", { name: "Last read" }).click();
	await account(owner, reader).getByRole("link", { name: reader }).click();
	await expect(owner.getByRole("heading", { name: reader })).toBeVisible();
	await owner.getByRole("link", { name: "Back to the list" }).click();
	await expect(search).toHaveValue(reader);
	await expect(
		owner.getByRole("columnheader", { name: "Last read" }),
	).toHaveAttribute("aria-sort", "descending");
	await expect(account(owner, invited)).toHaveCount(0);
	await search.fill(reader);

	// Deleting takes the exact address, then the account is really gone.
	await openMenu(reader);
	await owner.getByRole("button", { name: "Delete account…" }).click();
	const dialog = owner.getByRole("dialog");
	const confirm = dialog.getByRole("button", { name: "Delete account" });
	await dialog.getByRole("textbox").fill("DELETE");
	await expect(confirm).toBeDisabled();
	await dialog.getByRole("textbox").fill(reader);
	await confirm.click();
	await expect(owner.getByRole("status")).toHaveText(/^Deleted /);
	await search.fill("");
	await expectEveryoneOnce(everyone);
	await expect(account(owner, reader)).toHaveCount(0);
	await readerPage.context().clearCookies();
	await readerPage.evaluate(() => localStorage.clear());
	await readerPage.goto("/sign-in");
	await signInAsReader();
	await expect(readerPage.getByText(/Invalid email or password/)).toBeVisible();
});

// Here because the setting applies to the whole backend, like sign-ups above.
test("a new person confirms their email before they can sign in", async ({
	page,
}) => {
	const email = `e2e-confirm-${stamp}@test.local`;
	const secret = convex("env", "get", "BETTER_AUTH_SECRET").toString().trim();
	convex("env", "set", "REQUIRE_EMAIL_VERIFICATION", "true");
	try {
		await page.goto("/sign-up");
		await page.getByPlaceholder("Name").fill("Someone");
		await page.getByPlaceholder("Email").fill(email);
		await page.getByPlaceholder("Password").fill(password);
		await page.getByRole("button", { name: "Create account" }).click();
		await expect(
			page.getByRole("heading", { name: "Check your email" }),
		).toBeVisible();
		await page.getByRole("link", { name: "sign in", exact: true }).click();
		const signIn = async () => {
			await page.getByPlaceholder("Email").fill(email);
			await page.getByPlaceholder("Password").fill(password);
			await page.getByRole("button", { name: "Sign in" }).click();
		};
		await signIn();
		await expect(page.getByText(/Confirm your email first/)).toBeVisible();
		await page.getByRole("button", { name: "Send the link again" }).click();
		await expect(page.getByText(/Check your inbox/)).toBeVisible();

		await page.goto("/confirm-email?token=not-a-real-one");
		await expect(page.getByText("This link no longer works")).toBeVisible();

		// No mail is sent here, so make the token the email would have carried.
		const part = (value: object) =>
			Buffer.from(JSON.stringify(value)).toString("base64url");
		const now = Math.floor(Date.now() / 1000);
		const unsigned = `${part({ alg: "HS256" })}.${part({ email, iat: now, exp: now + 600 })}`;
		const signature = createHmac("sha256", secret)
			.update(unsigned)
			.digest("base64url");
		await page.goto(`/confirm-email?token=${unsigned}.${signature}`);
		await expect(
			page.getByRole("heading", { name: "Email confirmed" }),
		).toBeVisible();
		await page
			.locator(".surface")
			.getByRole("link", { name: "Sign in" })
			.click();
		await signIn();
		await page.waitForURL("**/library");
	} finally {
		convex("env", "remove", "REQUIRE_EMAIL_VERIFICATION");
	}
});
