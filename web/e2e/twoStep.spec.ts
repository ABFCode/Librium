import { expect, test } from "@playwright/test";
import { totp } from "../src/test/totp";
import { buildFixtureEpub } from "./fixtureEpub";

test("two-step sign-in, from turning it on to losing the phone", async ({
	page,
}) => {
	test.setTimeout(60_000);
	const email = `e2e-two-step-${Date.now()}@test.local`;
	const password = "e2e-password-123";
	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Someone");
	await page.getByPlaceholder("Email").fill(email);
	await page.getByPlaceholder("Password").fill(password);
	await page.getByRole("button", { name: "Create account" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });

	const dialog = page.getByRole("dialog", { name: "Two-step sign-in" });
	const openDialog = async (button: string) => {
		await page.getByRole("button", { name: "Your account" }).click();
		await page.getByRole("button", { name: "Account & storage" }).click();
		await page.getByRole("button", { name: button, exact: true }).click();
	};
	await openDialog("Set up");
	const passwordField = dialog.getByLabel("Your password");
	await expect(passwordField).toBeFocused();
	await passwordField.fill("not-the-password");
	await dialog.getByRole("button", { name: "Continue" }).click();
	await expect(dialog.getByRole("alert")).toHaveText(/password isn't right/);
	await passwordField.fill(password);
	await dialog.getByRole("button", { name: "Continue" }).click();
	await expect(dialog.getByRole("img", { name: "Code to scan" })).toBeVisible();
	await dialog.getByRole("button", { name: /Show the key/ }).click();
	const key = await dialog.getByTestId("two-step-key").innerText();
	// The sixth digit submits.
	const setupCode = dialog.getByLabel("6-digit code");
	await setupCode.fill("000000");
	await expect(dialog.getByRole("alert")).toHaveText(/code isn't right/);
	await setupCode.fill(totp(key));
	await expect(
		dialog.getByRole("heading", { name: "Save your backup codes" }),
	).toBeVisible();
	const backupCodes = await dialog.getByRole("listitem").allInnerTexts();
	expect(backupCodes).toHaveLength(10);
	await dialog.getByRole("button", { name: "I saved them" }).click();
	await expect(page.getByText("Two-step sign-in is on")).toBeVisible();
	await page.getByRole("button", { name: "Close" }).click();

	// Turning it on replaced the session. Saving must carry on regardless.
	await page.goto("/import");
	await page.locator('input[type="file"][accept*="epub"]').setInputFiles({
		name: "two-step.epub",
		mimeType: "application/epub+zip",
		buffer: Buffer.from(buildFixtureEpub("Two Step Fixture")),
	});
	await page.getByRole("button", { name: /Import 1 book/ }).click();
	await expect(page.locator(".queue-status")).toHaveText("Ready", {
		timeout: 20_000,
	});

	const passwordStep = async () => {
		await page.getByRole("button", { name: "Your account" }).click();
		await page.getByRole("button", { name: "Sign out" }).click();
		await page.goto("/sign-in");
		await page.getByPlaceholder("Email").fill(email);
		await page.getByPlaceholder("Password").fill(password);
		await page.getByRole("button", { name: "Sign in" }).click();
		await expect(
			page.getByRole("heading", { name: "Enter your code" }),
		).toBeVisible();
	};
	const enterCode = (code: string) =>
		page.getByLabel("6-digit code").fill(code);
	await passwordStep();
	// Leaving halfway leads nowhere: the password alone is not a sign-in.
	await page.goto("/library");
	await page.waitForURL("**/sign-in");
	await page.getByPlaceholder("Email").fill(email);
	await page.getByPlaceholder("Password").fill(password);
	await page.getByRole("button", { name: "Sign in" }).click();
	await enterCode("000000");
	await expect(page.getByRole("alert")).toHaveText(/code isn't right/);
	await enterCode(totp(key));
	await page.waitForURL("**/library");
	await expect(page.getByText("Two Step Fixture").first()).toBeVisible();

	await passwordStep();
	await page.getByRole("button", { name: /Use a backup code/ }).click();
	await page.getByLabel("Backup code").fill(backupCodes[0]);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.waitForURL("**/library");

	await openDialog("Manage");
	await dialog.getByRole("button", { name: "Turn off" }).click();
	await passwordField.fill(password);
	await dialog.getByRole("button", { name: "Turn off" }).click();
	await expect(dialog.getByRole("heading", { name: "It's off" })).toBeVisible();
	await dialog.getByRole("button", { name: "Done" }).click();
	await expect(page.getByText("Two-step sign-in is off")).toBeVisible();
});
