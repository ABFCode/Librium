import { expect, type Locator, type Page } from "@playwright/test";
import { buildFixtureEpub } from "./fixtureEpub";

/** A new account with one book, open at its first chapter. Its email address. */
export const openNewBook = async (
	page: Page,
	title: string,
	book = buildFixtureEpub(title),
	words = "Chapter one, paragraph 2",
) => {
	const slug = title.toLowerCase().replace(/\W+/g, "-");
	const email = `e2e-${slug}-${Date.now()}@test.local`;
	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Reader");
	await page.getByPlaceholder("Email").fill(email);
	await page.getByPlaceholder("Password").fill("e2e-password-123");
	await page.getByRole("button", { name: "Create account" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });
	// Firefox takes the next address for an interruption until this one is there.
	await expect(page.getByText("Your library starts here")).toBeVisible({
		timeout: 20_000,
	});
	await page.goto("/import");
	await page.locator('input[type="file"][accept*="epub"]').setInputFiles({
		name: `${slug}.epub`,
		mimeType: "application/epub+zip",
		buffer: Buffer.from(book),
	});
	await expect(page.locator(".import-item")).toHaveAttribute(
		"data-status",
		/done|failed/,
		{ timeout: 30_000 },
	);
	await page.goto("/library");
	const card = page.locator(".book-card", { hasText: title });
	await expect(card).toBeVisible({ timeout: 15_000 });
	await card.getByRole("link").first().click();
	await expect(text(page)).toContainText(words, {
		timeout: 20_000,
	});
	return email;
};

export const text = (page: Page) => page.locator(".reader-main-scroll");

export const isQuiet = /is-quiet/;
export const shell = (page: Page) => page.locator(".reader-shell");

/** A tap at a place in the text, in parts of its width and height. */
export const tap = async (page: Page, across: number, down = 0.5) => {
	const box = await text(page).boundingBox();
	if (!box) {
		throw new Error("The reader has no size");
	}
	await page.touchscreen.tap(
		box.x + box.width * across,
		box.y + box.height * down,
	);
};

/** What this device has saved of its first book. */
export const place = (page: Page) =>
	page.evaluate(async () => {
		const { db } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		const [row] = await db.progress.toArray();
		if (!row) {
			return null;
		}
		const { sectionIndex, blockIndex, dirty, syncedServerTime } = row;
		return { sectionIndex, blockIndex, dirty, syncedServerTime };
	});

/** As by hand: a page that moves without that was moved by late pictures or lines. */
export const scrollTo = (page: Page, top: number) =>
	text(page).evaluate((element, top) => {
		element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
		element.scrollTo(0, top);
	}, top);

/** The same, to a part of the text. */
export const scrollToPart = (part: Locator) =>
	part.evaluate((element) => {
		element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
		element.scrollIntoView();
	});
