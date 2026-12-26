import { expect, type Page, test } from "@playwright/test";
import { chapterLine, chooseChapter, openPanel, searchFor } from "./reader";
import { isQuiet, openNewBook, shell, tap, text } from "./readerFixture";

const chapterIs = (page: Page, name: RegExp) =>
	expect(chapterLine(page)).toHaveAttribute("aria-valuetext", name);
const scrollTop = (page: Page) =>
	text(page).evaluate((element) => element.scrollTop);
const isAtStart = async (page: Page) => {
	// Also after the place was saved, which must not move it.
	await page.waitForTimeout(800);
	expect(await scrollTop(page)).toBe(0);
};
/** How far the first box is above the second one. */
const gap = (page: Page, upper: string, lower: string) =>
	page.evaluate(
		([a, b]) => {
			const box = (s: string) =>
				document.querySelector(s)?.getBoundingClientRect();
			return (box(b)?.top ?? 0) - (box(a)?.bottom ?? 0);
		},
		[upper, lower],
	);

test("the reader on a phone", async ({ browser }) => {
	test.setTimeout(120_000);
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
	});
	const page = await context.newPage();
	await openNewBook(page, "Phone Reader");
	// The way that takes longer, where the text comes after the chapter is known.
	await page.reload();
	await expect(text(page)).toContainText("Chapter one, paragraph 2");
	await isAtStart(page);
	expect(
		await gap(page, ".reader-topbar", ".reader-opening"),
	).toBeGreaterThanOrEqual(0);

	// From chapter to chapter, always to the start.
	const previous = page.locator(
		'.reader-botbar [aria-label="Previous chapter"]',
	);
	const next = page.locator('.reader-botbar [aria-label="Next chapter"]');
	await expect(previous).toBeDisabled();
	await next.click();
	await chapterIs(page, /^Chapter II\./);
	await expect(page.locator(".reader-title")).toHaveText("The Middle");
	await isAtStart(page);
	await previous.click();
	await chapterIs(page, /^Chapter I\./);
	await isAtStart(page);

	// Small steps add up to one movement, and the bars go.
	await text(page).evaluate(async (element) => {
		// Only then is it someone who scrolls.
		element.dispatchEvent(new Event("touchmove", { bubbles: true }));
		for (let step = 0; step < 20; step += 1) {
			element.scrollTop += 4;
			await new Promise(requestAnimationFrame);
		}
	});
	await expect(shell(page)).toHaveClass(isQuiet);
	await text(page).evaluate((element) => {
		element.scrollTop = 0;
	});
	await expect(shell(page)).not.toHaveClass(isQuiet);

	// A tap in the middle. One at the side does nothing while the text scrolls.
	await tap(page, 0.5);
	await expect(shell(page)).toHaveClass(isQuiet);
	await tap(page, 0.02);
	await expect(shell(page)).toHaveClass(isQuiet);
	await tap(page, 0.5);
	await expect(shell(page)).not.toHaveClass(isQuiet);

	await chooseChapter(page, 1);
	await chapterIs(page, /^Chapter II\./);
	await expect(page.locator(".reader-panel")).toHaveCount(0);
	await isAtStart(page);
	// There is a way back from looking something up.
	await page
		.locator(".reader-back")
		.getByRole("button", { name: "Back to Chapter I" })
		.click();
	await chapterIs(page, /^Chapter I\./);
	await expect(page.locator(".reader-back")).toHaveCount(0);

	// What is found stands below the bar, and what comes later is not given away.
	// The cursor goes into a panel that is still sliding in. Nothing may follow it.
	await page.locator('button[data-tooltip="Search"]').click();
	const slides: number[] = [];
	for (let look = 0; look < 6; look++) {
		slides.push(
			await shell(page).evaluate((element) => element.scrollTop),
			await page.evaluate(() => window.scrollY),
		);
		await page.waitForTimeout(50);
	}
	expect(Math.max(...slides)).toBe(0);
	await searchFor(page, "xylophone-harvest");
	await expect(page.locator(".reader-panel")).toContainText(
		"Nothing in what you've read so far",
	);
	await expect(page.locator(".reader-hit")).toHaveCount(0);
	await page.getByRole("button", { name: "Show 1 from later on" }).click();
	await expect(page.locator(".reader-hit mark")).toHaveText(
		"xylophone-harvest",
	);
	await page.locator(".reader-hit").click();
	await expect(page.locator(".reader-panel")).toHaveCount(0);
	await chapterIs(page, /^Chapter II\./);
	const found = '[data-chunk-index="7"]';
	await expect(page.locator(found)).toContainText("xylophone-harvest");
	await expect
		.poll(() => gap(page, ".reader-topbar", found))
		.toBeGreaterThanOrEqual(0);
	expect(await gap(page, ".reader-topbar", found)).toBeLessThan(60);

	// Bookmarks. Nothing asks for a name.
	const bookmark = page.locator(".reader-bookmark-button");
	const notice = page.locator(".reader-bookmark-notice");
	if (/is-quiet/.test((await shell(page).getAttribute("class")) ?? "")) {
		await tap(page, 0.5);
	}
	await expect(bookmark).toHaveAttribute("aria-pressed", "false");
	await bookmark.click();
	await expect(notice).toHaveText("Bookmark added");
	await expect(bookmark).toHaveAttribute("aria-pressed", "true");
	await bookmark.click();
	await expect(notice).toHaveText("Bookmark removed");
	await expect(bookmark).toHaveAttribute("aria-pressed", "false");
	await bookmark.click();
	await expect(bookmark).toHaveAttribute("aria-pressed", "true");
	await openPanel(page, "Bookmarks");
	const list = page.locator(".reader-bookmark");
	await expect(list).toContainText("Chapter II. The Middle");
	await expect(list).toContainText("xylophone-harvest");
	await page.getByRole("button", { name: "Name this bookmark" }).click();
	const name = page.getByLabel("Name of this bookmark");
	await expect(name).toBeFocused();
	await name.fill("Search location");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(list).toContainText("Search location");
	await list.locator(".reader-hit").click();
	await expect(page.locator(".reader-panel")).toHaveCount(0);

	// Everything fits on the smallest phone.
	await page.setViewportSize({ width: 320, height: 640 });
	await page
		.locator('button[data-tooltip="Text and page"]')
		.evaluate((button: HTMLButtonElement) => button.click());
	const look = page.locator(".reader-look");
	await expect(look).toBeVisible();
	await page.waitForTimeout(300);
	const box = await look.boundingBox();
	expect(box?.x).toBe(0);
	expect(box?.width).toBe(320);
	// Some text stays in view, to see what a setting does.
	expect(box?.y ?? 0).toBeGreaterThan(150);
	expect(
		await look.evaluate((element) => element.scrollWidth - element.clientWidth),
	).toBe(0);
	await page.getByRole("button", { name: "Close settings" }).click();
	const sizes = await page
		.locator(".reader-topbar, .reader-botbar")
		.locator("button")
		.evaluateAll((buttons) =>
			buttons.map((button) => button.getBoundingClientRect().width),
		);
	expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
	await page.setViewportSize({ width: 390, height: 844 });

	// The way on is above the bar when the chapter ends.
	await text(page).evaluate((element) => {
		element.dispatchEvent(new Event("touchmove", { bubbles: true }));
		element.scrollTop = element.scrollHeight;
	});
	await expect(shell(page)).toHaveClass(isQuiet);
	await tap(page, 0.5, 0.3);
	await expect(shell(page)).not.toHaveClass(isQuiet);
	await expect
		.poll(() => gap(page, ".reader-turn.is-next", ".reader-botbar"))
		.toBeGreaterThanOrEqual(0);
	await page.locator(".reader-turn.is-next").click();
	await chapterIs(page, /^Chapter III\./);
	await isAtStart(page);

	// Still the phone's reader when it is turned.
	await page.setViewportSize({ width: 844, height: 390 });
	await expect(page.locator(".reader-book-title")).toBeHidden();
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	).toBe(true);
	await context.close();
});
