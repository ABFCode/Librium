import { expect, test } from "@playwright/test";
import { buildFixtureEpub } from "./fixtureEpub";

// Someone who drops a folder shouldn't have to sit and watch: a book that is
// ready can be opened while the rest are still coming, and the library must
// not back up a second time what the import is already uploading.
test("books keep arriving while one is being read", async ({ page }) => {
	test.setTimeout(90_000);
	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Impatient Reader");
	await page
		.getByPlaceholder("Email")
		.fill(`e2e-impatient-${Date.now()}@test.local`);
	await page.getByPlaceholder("Password").fill("e2e-password-123");
	await page.getByRole("button", { name: "Create account" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });

	const uploads: string[] = [];
	await page.route("**/*", async (route) => {
		if (route.request().method() === "PUT") {
			uploads.push(new URL(route.request().url()).pathname);
			await new Promise((resolve) => setTimeout(resolve, 3000));
		}
		await route.continue();
	});

	await page.getByRole("link", { name: "Add books" }).first().click();
	const titles = ["First Arrival", "Second Arrival", "Third Arrival"];
	await page.locator('input[type="file"][accept*="epub"]').setInputFiles(
		titles.map((title) => ({
			name: `${title}.epub`,
			mimeType: "application/epub+zip",
			buffer: Buffer.from(buildFixtureEpub(title)),
		})),
	);
	await page.getByRole("link", { name: titles[0] }).click();
	await expect(page.locator(".reader-content")).toContainText("Chapter one");

	// Back in the library, the others turn up without another click.
	await page.goBack();
	await page.getByRole("link", { name: "Library", exact: true }).click();
	for (const title of titles) {
		await expect(page.locator(".book-card", { hasText: title })).toBeVisible({
			timeout: 20_000,
		});
	}
	await expect
		.poll(() => new Set(uploads).size, { timeout: 20_000 })
		.toBeGreaterThanOrEqual(3);
	await page.waitForTimeout(4000);
	expect(uploads.length).toBe(new Set(uploads).size);
	await expect(page.getByText(/not backed up yet/)).toHaveCount(0);
});
