import { expect, test } from "@playwright/test";

// Search the real bundled catalog without relying on a third-party mirror in CI.
test("find a free edition from the empty library and from Add books", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 780 });
	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Reader");
	await page
		.getByPlaceholder("Email")
		.fill(`e2e-discover-${Date.now()}@test.local`);
	await page.getByPlaceholder("Password").fill("e2e-password-123");
	await page.getByRole("button", { name: "Create account" }).click();
	const browse = page.getByRole("link", { name: "Browse free books" });
	await page.route(
		"**/catalog/gutenberg.bin",
		(route) =>
			route.fulfill({
				status: 200,
				contentType: "text/html",
				body: "<html>Wrong asset</html>",
			}),
		{
			times: 1,
		},
	);
	await browse.click();
	await page.getByRole("button", { name: "Try again" }).click();
	const cards = page.locator(".book-grid .book-card");
	await expect(cards).toHaveCount(24);
	await page.setViewportSize({ width: 320, height: 740 });
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBe(320);
	await expect(
		page.getByRole("link", { name: "Library", exact: true }),
	).toBeVisible();
	await page.setViewportSize({ width: 375, height: 780 });
	await page.getByRole("button", { name: "A mystery to solve" }).click();
	const shelf = page.locator(".catalog-strip");
	await expect(shelf).toHaveCount(1);
	await shelf
		.getByRole("button", { name: /Sherlock Holmes/ })
		.first()
		.click();
	await expect(
		page.getByRole("link", { name: /Project Gutenberg #/ }),
	).toHaveAttribute("href", /^https:\/\/www\.gutenberg\.org\/ebooks\/\d+$/);
	await expect(
		page.getByRole("button", { name: "Add to library" }),
	).toBeEnabled();
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Show more" }).click();
	await expect(cards).toHaveCount(48);
	await page.getByLabel("Subject").selectOption("Novels");
	await page.getByLabel("Language").selectOption("en");
	const box = page.getByRole("searchbox");
	await box.fill("bronte eyre");
	await expect(
		cards.filter({ hasText: "Charlotte Brontë" }).first(),
	).toBeVisible();
	await box.fill("https://www.gutenberg.org/ebooks/1342");
	await expect(cards).toHaveCount(1);
	await cards.click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("Pride and Prejudice");
	await expect(
		dialog.getByRole("button", { name: "Add to library" }),
	).toBeEnabled();
	await expect(dialog.getByText("Auto-generated summary")).toBeVisible();
	await dialog.getByLabel("Edition").selectOption({ index: 1 });
	await expect(dialog).toContainText("#42671");
	await expect(
		dialog.getByRole("button", { name: "Start reading" }),
	).toBeInViewport();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await box.fill("qqqqqqqqnoresults");
	await expect(page.getByText(/No books found/)).toBeVisible();
	await page.getByRole("button", { name: "Clear all" }).click();
	await expect(cards).toHaveCount(24);
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBe(375);
	await page.getByRole("link", { name: "Add books" }).first().click();
	await browse.click();
	await expect(cards).toHaveCount(24);
});
