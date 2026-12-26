import { expect, type Page, test } from "@playwright/test";
import { buildEpub } from "./fixtureEpub";
import {
	chapterLine,
	chooseChapter,
	closePanel,
	openPanel,
	searchFor,
} from "./reader";
import { openNewBook, shell, text } from "./readerFixture";

// Books that are one file with one entry in their contents, and chapters so long
// that they are drawn in pieces.

const prose = (name: string, count: number) =>
	Array.from(
		{ length: count },
		(_, i) =>
			`<p>${name} ${i + 1}. ${"Steady words, one after another, long enough to fill the page. ".repeat(8)}</p>`,
	).join("");
const paragraph = (page: Page, words: string) =>
	text(page).locator("[data-chunk-index]", { hasText: words });
const topOf = (page: Page, words: string) =>
	paragraph(page, words).evaluate(
		(element) => element.getBoundingClientRect().top,
	);
const drawn = (page: Page) => text(page).locator("[data-chunk-index]").count();
const saved = (page: Page) =>
	page.evaluate(async () => {
		const { db } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		return (await db.progress.toArray())[0];
	});
/** Turns the wheel until the words are in view. */
const scrollTo = async (page: Page, words: string, by: number) => {
	await text(page).hover();
	await expect(async () => {
		await page.mouse.wheel(0, by);
		await expect(paragraph(page, words)).toBeInViewport({ timeout: 150 });
	}).toPass({ intervals: [20], timeout: 45_000 });
};

test("a whole novel in one entry has its chapters", async ({ page }) => {
	test.setTimeout(90_000);
	const title = "One Entry";
	const body = [1, 2, 3, 4]
		.map((n) => `<p>Chapter ${n}</p>${prose(`Tale ${n}, line`, 60)}`)
		.join("");
	const book = buildEpub(title, [["a", title, body]]);
	await openNewBook(page, title, book, "Tale 1, line 1.");
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 1",
	);
	await expect(text(page)).not.toContainText("Tale 2, line 1.");

	await openPanel(page, "Chapters");
	await expect(page.locator(".reader-panel [data-chapter]")).toHaveText([
		/One Entry/,
		/Chapter 1/,
		/Chapter 2/,
		/Chapter 3/,
		/Chapter 4/,
	]);
	await chooseChapter(page, 3);
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 3",
	);
	await expect(text(page).locator(".reader-title")).toHaveText("Chapter 3");
	await expect(text(page)).not.toContainText("Tale 2, line 60.");
	await expect(text(page)).not.toContainText("Tale 4, line 1.");

	// A search leads into another of them, and back.
	await searchFor(page, "Tale 2, line 40");
	const hit = page.locator(".reader-hit").first();
	await expect(hit).toContainText("Chapter 2");
	await hit.click();
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 2",
	);
	await expect(paragraph(page, "Tale 2, line 40.")).toBeInViewport();
	// To where the first of these visits began.
	await page.locator(".reader-back").getByText("Back to Chapter 1").click();
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 1",
	);
	await closePanel(page);
	await chooseChapter(page, 3);
	await expect(paragraph(page, "Tale 3, line 1.")).toBeInViewport();

	// The place is saved as before there were chapters: by section and block.
	await paragraph(page, "Tale 3, line 30.").evaluate((e) => e.scrollIntoView());
	await expect
		.poll(async () => (await saved(page)).blockIndex)
		.toBeGreaterThan(145);
	expect((await saved(page)).sectionIndex).toBe(0);
	await page.reload();
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 3",
	);
	await expect(paragraph(page, "Tale 3, line 30.")).toBeInViewport();

	await page.getByRole("button", { name: "Next chapter" }).last().click();
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 4",
	);
	await expect(text(page).getByText("Back to your library")).toBeAttached();
	await page.goto("/library");
	await expect(page.locator(".scene-chapter")).toHaveText("Chapter 4");
	await expect(page.locator(".scene-books small").first()).toHaveText("0 left");
});

test("a very long chapter is drawn in pieces", async ({ page }) => {
	test.setTimeout(120_000);
	const title = "Endless";
	const book = buildEpub(title, [
		["a", "Before", "<p>The first words.</p>"],
		["b", "Endless Rain", prose("Rain", 800)],
		["c", "After", "<p>The last words.</p>"],
	]);
	await openNewBook(page, title, book, "The first words.");
	await chooseChapter(page, 1);
	await expect(paragraph(page, "Rain 1.")).toBeInViewport();
	expect(await drawn(page)).toBeLessThan(300);

	// Down over the edges of the pieces, without a step.
	await scrollTo(page, "Rain 160.", 900);
	// To the middle, and up over an edge. The bars come back at the top.
	await page.mouse.move(600, 5);
	await searchFor(page, "Rain 400.");
	await page.locator(".reader-hit, .reader-more").first().waitFor();
	if (await page.locator(".reader-more").count()) {
		await page.locator(".reader-more").click();
	}
	await page.locator(".reader-hit").first().click();
	await page.getByRole("button", { name: "Close panel" }).click();
	await expect(paragraph(page, "Rain 400.")).toBeInViewport();
	await expect(paragraph(page, "Rain 1.")).toHaveCount(0);
	const before = await topOf(page, "Rain 400.");
	await page.waitForTimeout(600);
	expect(Math.abs((await topOf(page, "Rain 400.")) - before)).toBeLessThan(2);
	await scrollTo(page, "Rain 300.", -700);
	const numbers = await text(page)
		.locator("[data-chunk-index]")
		.evaluateAll((all) =>
			all.map((e) => Number((e as HTMLElement).dataset.chunkIndex)),
		);
	expect(numbers).toEqual(numbers.map((_, i) => numbers[0] + i));

	// The place is the same after opening it again.
	await page.waitForTimeout(900);
	const { blockIndex, sectionFraction } = await saved(page);
	expect(sectionFraction).toBeCloseTo(blockIndex / 801, 1);
	const top = await topOf(page, "Rain 300.");
	await page.reload();
	await expect(paragraph(page, "Rain 300.")).toBeInViewport();
	expect(Math.abs((await topOf(page, "Rain 300.")) - top)).toBeLessThan(4);

	await page.keyboard.press("End");
	await expect(paragraph(page, "Rain 800.")).toBeInViewport();
	await expect(page.locator(".reader-chapter-end")).toBeInViewport();
	await expect.poll(async () => (await saved(page)).sectionFraction).toBe(1);
	await page.keyboard.press("Home");
	await expect(text(page).locator(".reader-title")).toBeInViewport();
	await expect.poll(async () => (await saved(page)).sectionFraction).toBe(0);
});

test("the percentage goes by the length of the text", async ({ page }) => {
	const title = "Mostly One";
	const book = buildEpub(title, [
		["a", "Before", "<p>The first words.</p>"],
		["b", "Part One", prose("Early", 60)],
		["c", "Part Two", prose("Late", 180)],
	]);
	await openNewBook(page, title, book, "The first words.");
	const where = page.locator(".reader-where");
	await expect(where).toContainText("0.0%");
	await chooseChapter(page, 2);
	await expect(where).toContainText(/\b25%/);
	await paragraph(page, "Late 90.").evaluate((e) => e.scrollIntoView());
	await expect(where).toContainText(/\b6[23]%/);
	await expect
		.poll(async () => (await saved(page)).bookFraction)
		.toBeCloseTo(0.625, 1);
	await expect.poll(async () => (await saved(page)).dirty).toBe(0);

	// The library says the same, and so does a device that never had the book.
	await page.goto("/library");
	await expect(page.locator(".scene-now")).toContainText(/6[23]% read/);
	await page.evaluate(async () => {
		const { db } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		await Promise.all([db.progress.clear(), db.contents.clear()]);
	});
	await page.reload();
	await expect(page.locator(".scene-now")).toContainText(/6[23]% read/);
});

test("pages go on from one piece to the next", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	test.setTimeout(120_000);
	const title = "Endless Pages";
	const book = buildEpub(title, [
		["a", "Before", "<p>The first words.</p>"],
		["b", "Endless Rain", prose("Rain", 400)],
		["c", "After", "<p>The last words.</p>"],
	]);
	await openNewBook(page, title, book, "The first words.");
	await page.getByRole("button", { name: "Text and page" }).click();
	await page.getByRole("button", { name: "Pages" }).click();
	await page.keyboard.press("Escape");
	await expect(shell(page)).toHaveClass(/is-pages/);
	await chooseChapter(page, 1);
	const number = page.locator(".reader-page-number");
	await expect(number).toHaveText(/^1 of about \d+$/);
	/** The paragraphs that can be seen, by their number. */
	const seen = () =>
		text(page).evaluate((view) => {
			const box = view.getBoundingClientRect();
			return [...view.querySelectorAll<HTMLElement>("[data-chunk-index]")]
				.filter((e) =>
					[...e.getClientRects()].some(
						(r) => r.right > box.left + 1 && r.left < box.right - 1,
					),
				)
				.map((e) => Number(e.dataset.chunkIndex));
		});
	// Every page, to the end: nothing left out, no page number twice.
	let last = -1;
	let page_ = 0;
	for (let turn = 0; turn < 400; turn++) {
		await page.waitForFunction(
			(n) =>
				Number.parseInt(
					document.querySelector(".reader-page-number")?.textContent ?? "",
					10,
				) !== n,
			page_,
		);
		page_ = Number.parseInt((await number.textContent()) ?? "", 10);
		await page.waitForTimeout(20);
		if (
			/After/.test(
				(await chapterLine(page).getAttribute("aria-valuetext")) ?? "",
			)
		) {
			break;
		}
		expect(page_).toBe(turn + 1);
		const here = await expect
			.poll(seen)
			.not.toEqual([])
			.then(() => seen());
		if (here.length > 0) {
			expect(here[0]).toBeLessThanOrEqual(last + 2);
			last = Math.max(last, ...here);
		}
		await page.keyboard.press("ArrowRight");
	}
	expect(last).toBe(400);
	// And back into the last page of it.
	await page.keyboard.press("ArrowLeft");
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Endless Rain",
	);
	await expect.poll(async () => (await seen()).at(-1)).toBe(400);
	await page.keyboard.press("Home");
	await expect(number).toHaveText(/^1 of/);
});

test("a book that is read again with other cuts keeps the place", async ({
	page,
}) => {
	test.setTimeout(90_000);
	const title = "Cut Again";
	const tales = [1, 2, 3, 4]
		.map((n) => `<p>Chapter ${n}</p>${prose(`Tale ${n}, line`, 60)}`)
		.join("");
	const book = buildEpub(title, [
		["a", "Before", prose("Early", 40)],
		["b", "The Tales", tales],
	]);
	await openNewBook(page, title, book, "Early 1.");
	await chooseChapter(page, 4);
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 3",
	);
	await paragraph(page, "Tale 3, line 30.").evaluate((e) => e.scrollIntoView());
	await expect
		.poll(async () => (await saved(page)).blockIndex)
		.toBeGreaterThan(145);
	const before = await saved(page);
	const top = await topOf(page, "Tale 3, line 30.");

	// As by a later version, which has each chapter begin a paragraph further on.
	await page.evaluate(async () => {
		const { db, saveImportedBook } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		const [{ bookId, title }] = await db.books.toArray();
		const sections = await db.sections
			.where("bookId")
			.equals(bookId)
			.sortBy("orderIndex");
		await db.books.update(bookId, { parserVersion: "older" });
		await new Promise((resolve) => setTimeout(resolve, 300));
		const parts = sections[1].parts.map(
			(part: { title: string; from: number }) => ({
				title: `${part.title}, anew`,
				from: part.from + 1,
			}),
		);
		sections[1] = { ...sections[1], parts };
		await saveImportedBook({ bookId, title, sections, images: [] });
	});
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Chapter 3, anew",
	);
	await expect(paragraph(page, "Tale 3, line 30.")).toBeInViewport();
	expect(Math.abs((await topOf(page, "Tale 3, line 30.")) - top)).toBeLessThan(
		3,
	);
	await page.waitForTimeout(700);
	const { sectionIndex, blockIndex } = await saved(page);
	expect([sectionIndex, blockIndex]).toEqual([
		before.sectionIndex,
		before.blockIndex,
	]);
});
