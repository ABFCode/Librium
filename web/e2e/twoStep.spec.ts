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
		await page.getByRole("button", { name: "Account & storage" }).click();
		await page.getByRole("button", { name: button, exact: true }).click();
	};
	await openDialog("Turn on");
	await dialog.getByLabel("Password").fill("not-the-password");
	await dialog.getByRole("button", { name: "Continue" }).click();
	await expect(dialog.getByRole("alert")).toHaveText(/password isn't right/);
	await dialog.getByLabel("Password").fill(password);
	await dialog.getByRole("button", { name: "Continue" }).click();
	await expect(dialog.getByRole("img", { name: "Code to scan" })).toBeVisible();
	await dialog.getByText("Can't scan it?").click();
	const key = await dialog.locator(".font-mono").innerText();
	await dialog.getByLabel("Code", { exact: true }).fill(totp(key));
	await dialog.getByRole("button", { name: "Turn on" }).click();
	await expect(dialog.getByText(/Save these backup codes/)).toBeVisible();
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
		await page.getByRole("button", { name: "Sign out" }).click();
		await page.goto("/sign-in");
		await page.getByPlaceholder("Email").fill(email);
		await page.getByPlaceholder("Password").fill(password);
		await page.getByRole("button", { name: "Sign in" }).click();
		await expect(
			page.getByRole("heading", { name: "One more step" }),
		).toBeVisible();
	};
	const answer = async (label: string, code: string) => {
		await page.getByLabel(label, { exact: true }).fill(code);
		await page.getByRole("button", { name: "Continue" }).click();
	};
	await passwordStep();
	// Leaving halfway leads nowhere: the password alone is not a sign-in.
	await page.goto("/library");
	await page.waitForURL("**/sign-in");
	await page.getByPlaceholder("Email").fill(email);
	await page.getByPlaceholder("Password").fill(password);
	await page.getByRole("button", { name: "Sign in" }).click();
	await answer("Code", "000000");
	await expect(page.getByRole("alert")).toHaveText(/code isn't right/);
	await answer("Code", totp(key));
	await page.waitForURL("**/library");
	await expect(page.getByText("Two Step Fixture").first()).toBeVisible();

	await passwordStep();
	await page.getByRole("button", { name: "Lost your phone?" }).click();
	await answer("Backup code", backupCodes[0]);
	await page.waitForURL("**/library");

	await openDialog("Change");
	await dialog.getByLabel("Password").fill(password);
	await dialog.getByRole("button", { name: "Turn off" }).click();
	await expect(dialog.getByText(/It's off/)).toBeVisible();
	await dialog.getByRole("button", { name: "Done" }).click();
	await expect(page.getByText("Two-step sign-in is off")).toBeVisible();
});
