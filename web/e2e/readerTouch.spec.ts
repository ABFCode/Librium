import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { openNewBook, shell, text } from "./readerFixture";

/** A finger that stays down until it has stopped, so that nothing goes on by itself. */
const drag = async (
	page: Page,
	touch: CDPSession,
	from: number,
	to: number,
) => {
	const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
		touch.send("Input.dispatchTouchEvent", {
			type,
			touchPoints: y === undefined ? [] : [{ x: 200, y }],
		});
	await send("touchStart", from);
	for (let step = 1; step <= 15; step++) {
		await send("touchMove", from + ((to - from) * step) / 15);
		await page.waitForTimeout(16);
	}
	for (let rest = 0; rest < 6; rest++) {
		await send("touchMove", to);
		await page.waitForTimeout(16);
	}
	await send("touchEnd");
	await page.waitForTimeout(300);
};

test("only the text moves under a finger", async ({ browser }) => {
	test.setTimeout(120_000);
	const context = await browser.newContext({
		viewport: { width: 390, height: 700 },
		hasTouch: true,
		isMobile: true,
	});
	const page = await context.newPage();
	await openNewBook(page, "Touch");
	// A phone's address bar, which no test browser has: a page as high as the
	// screen is higher than what can be seen.
	await page.addStyleTag({
		content: "@layer base { body { min-height: calc(100vh + 60px) } }",
	});
	const touch = await context.newCDPSession(page);
	const pageMoved = () => page.evaluate(() => Math.round(window.scrollY));
	const textMoved = () =>
		text(page).evaluate((element) => Math.round(element.scrollTop));

	await drag(page, touch, 500, 200);
	const read = await textMoved();
	// A little is used up before it counts as scrolling.
	expect(read).toBeGreaterThan(270);
	expect(read).toBeLessThanOrEqual(300);
	expect(await pageMoved()).toBe(0);
	// Back up, and on past the start.
	await drag(page, touch, 200, 600);
	await drag(page, touch, 200, 600);
	expect(await textMoved()).toBe(0);
	expect(await pageMoved()).toBe(0);
	// And past the end.
	await text(page).evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	await drag(page, touch, 500, 200);
	expect(await pageMoved()).toBe(0);

	// Up and down do nothing where pages turn.
	await text(page).evaluate((element) => {
		element.scrollTop = 0;
	});
	await expect(shell(page)).not.toHaveClass(/is-quiet/);
	await page.locator('button[data-tooltip="Text and page"]').click();
	await page.getByRole("button", { name: "Pages", exact: true }).click();
	await page.keyboard.press("Escape");
	await expect(page.locator(".reader-page-number")).toHaveText(/^1 of/);
	const place = () =>
		page
			.locator(".reader-title")
			.evaluate((element) => Math.round(element.getBoundingClientRect().top));
	const before = await place();
	await drag(page, touch, 500, 200);
	await drag(page, touch, 200, 500);
	expect(await pageMoved()).toBe(0);
	expect(await place()).toBe(before);
	await expect(page.locator(".reader-page-number")).toHaveText(/^1 of/);
	await context.close();
});
