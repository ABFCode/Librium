import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { chapterLine, chooseChapter, closePanel, openPanel } from "./reader";
import { openNewBook, text } from "./readerFixture";
import { select, selectionBar } from "./selection";

// Words that are marked stay marked: here, on another device, with other words
// around them, and in the file they are saved to.

/** What is painted, by its color. */
const painted = (page: Page) =>
	page.evaluate(() =>
		Object.fromEntries(
			[...CSS.highlights].map(([name, ranges]) => [
				name.replace("reader-mark-", ""),
				[...ranges].map((range) => (range as Range).toString()),
			]),
		),
	);
/** Clicks the middle of what is painted in this color. */
const clickOn = async (page: Page, color: string) => {
	const at = await page.evaluate((name) => {
		const [range] = [...(CSS.highlights.get(name) ?? [])] as Range[];
		range.startContainer.parentElement?.scrollIntoView({ block: "center" });
		const box = range.getClientRects()[0];
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	}, `reader-mark-${color}`);
	await page.mouse.click(at.x, at.y);
};
const sheet = (page: Page) => page.getByRole("region", { name: "Note" });

test("words are marked, noted, found again and saved to a file", async ({
	page,
	browser,
}) => {
	test.setTimeout(90_000);
	const email = await openNewBook(page, "Marked Words");
	await select(page, "Steady prose");
	await selectionBar(page).getByRole("button", { name: "Moss" }).click();
	await expect.poll(() => painted(page)).toEqual({ moss: ["Steady prose"] });

	// A click brings it back, for a note and another color.
	await clickOn(page, "moss");
	await expect(
		selectionBar(page).getByRole("button", { name: "Moss" }),
	).toHaveAttribute("aria-pressed", "true");
	await selectionBar(page).getByRole("button", { name: "Note" }).click();
	await sheet(page).getByLabel("Your note").fill("Who writes this?");
	await sheet(page).getByRole("button", { name: "Sky" }).click();
	await sheet(page).getByRole("button", { name: "Save" }).click();
	await expect
		.poll(() => painted(page))
		.toEqual({ sky: ["Steady prose"], noted: ["Steady prose"] });

	// The same words again are the same highlight. What is written stays, also when
	// the sheet is only closed, and the book behind it doesn't move meanwhile.
	await select(page, "Steady prose");
	await selectionBar(page).getByRole("button", { name: "Note" }).click();
	const field = sheet(page).getByLabel("Your note");
	await expect(field).toHaveValue("Who writes this?");
	await field.fill("Who writes this? Someone does.");
	await sheet(page).getByRole("button", { name: "Sky" }).click();
	await page.keyboard.press("ArrowRight");
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Fixture/);
	await page.keyboard.press("Escape");
	await expect(sheet(page)).toHaveCount(0);

	// A correction before it makes the line longer. The same words stay marked.
	await select(page, "Chapter one");
	await selectionBar(page).getByRole("button", { name: "Correct" }).click();
	const form = page.getByRole("region", { name: "Corrections" });
	await form.getByLabel("Show instead").fill("The very first chapter of all");
	await form.getByRole("button", { name: "Correct", exact: true }).click();
	await expect(text(page)).toContainText("The very first chapter of all,");
	await expect
		.poll(async () => (await painted(page)).sky)
		.toEqual(["Steady prose"]);

	// In another chapter, over the end of a paragraph.
	await chooseChapter(page, 1);
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Middle/);
	await page.evaluate(() => {
		const [first, second] = document.querySelectorAll(
			".reader-text [data-chunk-index]",
		);
		const from = first.firstChild as Text;
		getSelection()?.setBaseAndExtent(
			from,
			from.length - 6,
			second.firstChild as Text,
			7,
		);
	});
	await selectionBar(page).getByRole("button", { name: "Rose" }).click();
	await expect
		.poll(async () => (await painted(page)).rose)
		.toEqual([" here.", "Chapter"]);

	// The list has them in order, and leads there.
	await openPanel(page, "Highlights");
	const rows = page.locator(".reader-panel .reader-hit");
	await expect(rows).toHaveCount(2);
	await expect(rows.first()).toContainText("Who writes this? Someone does.");
	const [file] = await Promise.all([
		page.waitForEvent("download"),
		page.getByRole("button", { name: /Save as a text file/ }).click(),
	]);
	expect(file.suggestedFilename()).toBe("Marked Words highlights.md");
	expect(readFileSync(await file.path(), "utf8")).toMatch(
		/^# Marked Words\n[\s\S]*## Chapter I\. The Fixture Begins\n\n> Steady prose\n\nWho writes this\? Someone does\.\n\n## Chapter II\. The Middle\n\n> here\.\n>\n> Chapter\n$/,
	);
	await rows.first().click();
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Fixture/);
	await closePanel(page);
	await expect
		.poll(async () => (await painted(page)).sky)
		.toEqual(["Steady prose"]);

	// Another device has them, and what it removes is gone here as well.
	const other = await browser.newContext();
	const second = await other.newPage();
	await second.goto("/sign-in");
	await second.getByPlaceholder("Email").fill(email);
	await second.getByPlaceholder("Password").fill("e2e-password-123");
	await second.getByRole("button", { name: "Sign in" }).click();
	await second.waitForURL("**/library", { timeout: 20_000 });
	await second.locator(".book-card").getByRole("link").first().click();
	await expect
		.poll(async () => (await painted(second)).sky, { timeout: 20_000 })
		.toEqual(["Steady prose"]);
	const remove = selectionBar(second).getByRole("button", { name: "Remove" });
	// The page may still be on its way to where the first device was.
	await expect(async () => {
		await clickOn(second, "sky");
		await expect(remove).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 10_000 });
	await remove.click();
	await expect.poll(() => painted(second)).toEqual({});
	await expect.poll(() => painted(page), { timeout: 15_000 }).toEqual({});
	await other.close();
});

test("a tap on marked words turns no page, and closing their bar doesn't either", async ({
	browser,
}) => {
	const context = await browser.newContext({
		viewport: { width: 390, height: 780 },
		hasTouch: true,
		isMobile: true,
	});
	const page = await context.newPage();
	await page.addInitScript(() =>
		localStorage.setItem("librium:reader-layout", "pages"),
	);
	await openNewBook(page, "Tapped Words");
	const number = page.locator(".reader-page-number");
	await expect(number).toHaveText(/^1 of/);
	await select(page, "Steady prose");
	await selectionBar(page).getByRole("button", { name: "Amber" }).tap();
	await expect.poll(() => painted(page)).toEqual({ amber: ["Steady prose"] });
	const at = await page.evaluate(() => {
		const [range] = [...(CSS.highlights.get("reader-mark-amber") ?? [])];
		const box = (range as Range).getClientRects()[0];
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	});
	await page.touchscreen.tap(at.x, at.y);
	await expect(
		selectionBar(page).getByRole("button", { name: "Remove" }),
	).toBeVisible();
	await page.waitForTimeout(400);
	await page.touchscreen.tap(375, 500);
	await expect(selectionBar(page)).toHaveCount(0);
	await expect(number).toHaveText(/^1 of/);
	await page.waitForTimeout(400);
	await page.touchscreen.tap(375, 500);
	await expect(number).toHaveText(/^2 of/);
	await context.close();
});
