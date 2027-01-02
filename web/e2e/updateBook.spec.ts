import { expect, type Page, test } from "@playwright/test";
import { buildEpub } from "./fixtureEpub";
import { chapterLine, chooseChapter, openPanel } from "./reader";
import { openNewBook, text } from "./readerFixture";

// A web novel goes on, and its book gets the newer file. Everything that someone
// saved in it is still at the same words, on every device.

const DAYS = ["Monday", "Tuesday", "Wednesday", "Friday", "Sunday"];
const novel = (title: string, chapters: number[]) =>
	Buffer.from(
		buildEpub(
			title,
			chapters.map((n) => [
				`c${n}`,
				`Chapter ${n}. The road`,
				Array.from(
					{ length: 24 },
					(_, i) =>
						`<p>Line ${i} of chapter ${n}: on ${DAYS[(n + i) % 5]} ${n * 31 + i} riders came down the road, and nobody knew them in the old town.</p>`,
				).join(""),
			]),
		),
	);
const range = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => from + i);
const OLD = range(4, 20);
const NEW = range(1, 26);

const line = (page: Page, chapter: number, i: number) =>
	text(page).getByText(`Line ${i} of chapter ${chapter}:`);
const goToLine = async (page: Page, chapter: number, i: number) => {
	await line(page, chapter, i).evaluate((element) => {
		element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
		element.scrollIntoView({ block: "start" });
	});
	await expect
		.poll(() => savedLine(page))
		.toMatch(new RegExp(`^Line (${i - 1}|${i}) of chapter ${chapter}:`));
};
/** The words of the place that this device has saved, if the server has it, too. */
const savedLine = (page: Page) =>
	page.evaluate(async () => {
		const { db } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		const [row] = await db.progress.toArray();
		return row?.mark?.text ?? "";
	});
const isSent = (page: Page) =>
	expect
		.poll(() =>
			page.evaluate(async () => {
				const { db } = await import(
					/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
				);
				return (await db.progress.toArray())[0]?.dirty;
			}),
		)
		.toBe(0);
const isAt = async (page: Page, chapter: number, i: number) => {
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		new RegExp(`^Chapter ${chapter}\\.`),
		{ timeout: 20_000 },
	);
	await expect(line(page, chapter, i)).toBeInViewport();
};
const mark = async (page: Page) => {
	// The bars went away while it scrolled.
	await page.mouse.move(500, 200);
	await page.mouse.move(500, 8);
	await page.getByLabel("Bookmark this place").click();
	await expect(page.getByLabel("Bookmark this place")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
};
const cardOf = (page: Page, title: string) =>
	page.locator(".book-card", { hasText: title });
const chooseUpdate = async (page: Page, title: string, file: Buffer) => {
	await page.goto("/library");
	await cardOf(page, title).getByRole("button", { name: "Open menu" }).click();
	await page.getByRole("button", { name: "Update from file…" }).click();
	await page.getByLabel("Newer file of this book").setInputFiles({
		name: "newer.epub",
		mimeType: "application/epub+zip",
		buffer: file,
	});
};
const secondDevice = async (page: Page, email: string) => {
	const context = await page
		.context()
		.browser()
		?.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
	const phone = await context?.newPage();
	if (!phone) {
		throw new Error("No second device");
	}
	await phone.goto("/sign-in");
	await phone.getByPlaceholder("Email").fill(email);
	await phone.getByPlaceholder("Password").fill("e2e-password-123");
	await phone.getByRole("button", { name: "Sign in" }).click();
	await phone.waitForURL("**/library", { timeout: 20_000 });
	await expect(phone.locator(".book-card").first()).toBeVisible();
	return phone;
};

test("a newer file keeps the place, bookmarks and highlights on two devices", async ({
	page,
}) => {
	test.setTimeout(150_000);
	const title = "The Long Road";
	const email = await openNewBook(
		page,
		title,
		novel(title, OLD),
		"Line 0 of chapter 4",
	);
	const address = page.url();
	// A bookmark in two chapters, a highlight, and the place.
	await chooseChapter(page, 2);
	await goToLine(page, 6, 9);
	await mark(page);
	await chooseChapter(page, 12);
	await goToLine(page, 16, 5);
	await mark(page);
	await line(page, 16, 7).selectText();
	await page
		.getByRole("button", { name: /yellow|amber/i })
		.first()
		.click();
	await chooseChapter(page, 7);
	await goToLine(page, 11, 12);
	await isSent(page);

	const phone = await secondDevice(page, email);
	await phone.goto(address);
	await isAt(phone, 11, 12);
	await isSent(phone);
	// It reads on without a connection, in the old file.
	await phone.context().setOffline(true);
	await chooseChapter(phone, 9);
	await goToLine(phone, 13, 8);

	await chooseUpdate(page, title, novel(title, NEW));
	const dialog = page.getByRole("dialog", { name: "Update from file" });
	await expect(dialog).toContainText("9 new chapters. 17 now, 26 in the file.");
	await expect(dialog).toContainText(
		'You go on where you are, in "Chapter 11. The road".',
	);
	await expect(dialog).toContainText("Your bookmarks, highlights, collections");
	await dialog.getByRole("button", { name: "Update" }).click();
	await expect(dialog).toContainText("Updated.", { timeout: 20_000 });
	await dialog.getByRole("button", { name: "Done" }).click();
	await expect(cardOf(page, title)).toHaveCount(1);

	// Here it goes on at the same words, between more chapters.
	await cardOf(page, title).getByRole("link").first().click();
	await isAt(page, 11, 12);
	await openPanel(page, "Bookmarks");
	await expect(page.locator(".reader-bookmark")).toHaveText([
		/Chapter 6\. The road.*Line (8|9) of chapter 6/s,
		/Chapter 16\. The road.*Line (4|5) of chapter 16/s,
	]);
	await expect(page.locator(".reader-bookmark")).not.toContainText([
		"about there",
	]);

	// What the phone read meanwhile counts, although it was in the old file.
	await phone.context().setOffline(false);
	await isSent(phone);
	await isAt(phone, 13, 8);
	await expect
		.poll(
			() =>
				phone.evaluate(async () => {
					const { db } = await import(
						/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
					);
					return (await db.books.toArray())[0].sectionCount;
				}),
			{ timeout: 30_000 },
		)
		.toBe(26);
	await isAt(phone, 13, 8);
	await openPanel(phone, "Bookmarks");
	await expect(phone.locator(".reader-bookmark")).toHaveText([
		/Chapter 6\. The road.*Line (8|9) of chapter 6/s,
		/Chapter 16\. The road.*Line (4|5) of chapter 16/s,
	]);
	await openPanel(phone, "Highlights");
	await expect(phone.locator(".reader-panel")).toContainText(
		"Line 7 of chapter 16",
	);

	// And the computer goes there when it is opened again.
	await page.goto(address);
	await isAt(page, 13, 8);
	// From here on both read the same book.
	await chooseChapter(page, 24);
	await isAt(page, 25, 0);
	await isSent(page);
	await phone.goto("/library");
	await phone.goto(address);
	await isAt(phone, 25, 0);
	await phone.context().close();
});

test("says what it can't find, and changes nothing until it is told to", async ({
	page,
}) => {
	test.setTimeout(90_000);
	const title = "A Shorter Road";
	const old = novel(title, OLD);
	await openNewBook(page, title, old, "Line 0 of chapter 4");
	await chooseChapter(page, 5);
	await goToLine(page, 9, 6);
	await mark(page);
	await isSent(page);
	// The ninth chapter is gone.
	const next = OLD.filter((n) => n !== 9);
	await chooseUpdate(page, title, novel(title, next));
	const dialog = page.getByRole("dialog", { name: "Update from file" });
	await expect(dialog).toContainText("1 chapter fewer.");
	await expect(dialog).toContainText("aren't in the file");
	await expect(dialog).toContainText("1 bookmark can't be found in the file");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await cardOf(page, title).getByRole("link").first().click();
	await isAt(page, 9, 6);

	// Nor for a file that is another book, or the same one.
	await chooseUpdate(page, title, old);
	await expect(dialog.getByRole("alert")).toContainText("has already");
	await page.getByLabel("Newer file of this book").setInputFiles({
		name: "other.epub",
		mimeType: "application/epub+zip",
		buffer: Buffer.from(
			buildEpub("Another", [
				["a", "One", "<p>Something else entirely, from the first word on.</p>"],
			]),
		),
	});
	await expect(dialog).toContainText("It may be another book.");
	await expect(
		dialog.getByRole("button", { name: "Update anyway" }),
	).toBeVisible();
});

test("adding a newer file offers to update the book", async ({ page }) => {
	test.setTimeout(90_000);
	const title = "The Offered Road";
	await openNewBook(page, title, novel(title, OLD), "Line 0 of chapter 4");
	await chooseChapter(page, 3);
	await goToLine(page, 7, 4);
	await isSent(page);
	const add = async (chapters: number[]) => {
		await page.goto("/import");
		await page
			.locator('input[type="file"][accept*="epub"]')
			.first()
			.setInputFiles({
				name: `road-1-${chapters.length}.epub`,
				mimeType: "application/epub+zip",
				buffer: novel(`${title} (c1-${chapters.length})`, chapters),
			});
		await expect(page.locator(".import-item")).toHaveAttribute(
			"data-status",
			"asked",
			{ timeout: 20_000 },
		);
	};
	await add(NEW);
	await expect(page.locator(".import-state")).toContainText(
		"26 chapters in this file, 17 in your library",
	);
	await page.getByRole("button", { name: "Update", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Update from file" });
	await dialog.getByRole("button", { name: "Update" }).click();
	await dialog.getByRole("button", { name: "Done" }).click({ timeout: 20_000 });
	await expect(page.locator(".import-item")).toHaveAttribute(
		"data-status",
		"done",
	);
	await page.goto("/library");
	await expect(page.locator(".book-grid .book-card")).toHaveCount(1);
	await cardOf(page, title).getByRole("link").first().click();
	await isAt(page, 7, 4);

	// It can also be a book of its own.
	await add(range(1, 30));
	await page.getByRole("button", { name: "Add as new" }).click();
	await expect(page.locator(".import-item")).toHaveAttribute(
		"data-status",
		"done",
		{ timeout: 20_000 },
	);
	await page.goto("/library");
	await expect(page.locator(".book-grid .book-card")).toHaveCount(2);
});
