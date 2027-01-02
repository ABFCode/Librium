import { expect, test } from "@playwright/test";
import { kindleFile, protectedKindleFile } from "../src/test/kindleFixtures";

const file = (name: string, bytes: Uint8Array) => ({
	name,
	mimeType: "application/octet-stream",
	buffer: Buffer.from(bytes),
});

test("a Kindle book is added once, and read like any other", async ({
	page,
}) => {
	test.setTimeout(90_000);
	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Kindle Reader");
	await page
		.getByPlaceholder("Email")
		.fill(`e2e-kindle-${Date.now()}@test.local`);
	await page.getByPlaceholder("Password").fill("e2e-password-123");
	await page.getByRole("button", { name: "Create account" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });

	await page.goto("/import");
	const converter = page.waitForEvent("worker", {
		predicate: (worker) => worker.url().includes("convertToEpub"),
	});
	await page
		.locator('input[type="file"][accept*=".azw3"]')
		.setInputFiles([
			file("hill.mobi", kindleFile("older.mobi")),
			file("hill.azw3", kindleFile("newer.azw3")),
			file("bought.azw", protectedKindleFile()),
		]);
	await converter;
	const items = page.locator(".import-item");
	await expect(items).toHaveCount(2);
	await expect(page.getByText(/copy-protected/)).toBeVisible({
		timeout: 30_000,
	});
	await expect(page.locator('.import-item[data-status="done"]')).toHaveCount(
		1,
		{ timeout: 30_000 },
	);

	await page.getByRole("link", { name: "The Hill Road" }).click();
	await expect(
		page.getByText(/nobody spoke of what had happened/).first(),
	).toBeVisible({
		timeout: 15_000,
	});
});
