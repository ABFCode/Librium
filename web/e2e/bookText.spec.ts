import { expect, type Page, test } from "@playwright/test";
import { buildEpub } from "./fixtureEpub";
import { chapterLine } from "./reader";
import { isQuiet, openNewBook, shell, text } from "./readerFixture";

// What real books do that a tidy one doesn't, and how the reader shows it.

const prose = (name: string, count: number) =>
	Array.from(
		{ length: count },
		(_, i) =>
			`<p>${name} ${i + 1}. Steady words, one after another, long enough to fill a line or two of the page.</p>`,
	);
const paragraph = (page: Page, words: string) =>
	text(page).locator("[data-chunk-index]", { hasText: words });
const topOf = (page: Page, words: string) =>
	paragraph(page, words).evaluate(
		(element) => element.getBoundingClientRect().top,
	);

test("line breaks, notes and repeated chapters", async ({ page }) => {
	test.setTimeout(90_000);
	const title = "Untidy Book";
	const book = buildEpub(
		title,
		[
			[
				"a",
				"Rain",
				`<p>The first line.<br/><br/>The second one<sup><a href="n.xhtml#n30">30</a></sup>.<br/><br/>The third.</p><p>&#160;</p><p>Another scene.</p><p>&#160;</p>${prose("Rain", 6).join("")}`,
			],
			["b", "Snow", prose("Snow", 5).join("")],
			[
				"n",
				"Notes",
				prose("Note", 60)
					.map((note, i) => note.replace("<p>", `<p id="n${i + 1}">`))
					.join(""),
			],
		],
		[
			["a", "Part One"],
			["a", "Rain"],
			["b", "Snow"],
			["n", "Notes"],
		],
	);
	await openNewBook(page, title, book, "The first line.");

	// "Part One" is only a name. The text belongs to its first chapter.
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", "Rain");
	await expect(
		page.getByRole("button", { name: "Previous chapter", exact: true }).first(),
	).toBeDisabled();
	await expect(text(page).locator(".reader-title")).toHaveText("Rain");
	await expect(text(page).locator(".reader-opening img")).toHaveCount(0);
	await expect(paragraph(page, "The second one")).toHaveText(
		"The second one30.",
	);
	await expect(paragraph(page, "Another scene.")).toHaveClass(/has-pause/);

	// The note itself, not the top of the notes, and back.
	// With the bars away, which have the way back.
	await text(page).evaluate((element) => {
		element.dispatchEvent(new Event("touchmove", { bubbles: true }));
		element.scrollTop = 60;
	});
	await expect(shell(page)).toHaveClass(isQuiet);
	await text(page).getByRole("link", { name: "30" }).click();
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", "Notes");
	await expect.poll(() => topOf(page, "Note 30.")).toBeLessThan(160);
	expect(await topOf(page, "Note 30.")).toBeGreaterThan(0);
	// The text shifts a little by itself, as when a typeface arrives. That is no
	// reason to take the way back away.
	await text(page).evaluate((element) => element.scrollBy(0, 60));
	await page.waitForTimeout(300);
	await page.getByRole("button", { name: "Back to Rain" }).click();
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", "Rain");
});

test("a book that is read again while it is open keeps the place", async ({
	page,
}) => {
	test.setTimeout(90_000);
	const title = "Read Again";
	await openNewBook(page, title);
	await paragraph(page, "Chapter one, paragraph 20.").evaluate((element) =>
		element.scrollIntoView(),
	);
	await page.waitForTimeout(700);
	await expect(paragraph(page, "Chapter one, paragraph 20.")).toBeInViewport();
	const before = await topOf(page, "Chapter one, paragraph 20.");
	// As after an update that finds two chapters in the first entry's text.
	await page.evaluate(async () => {
		const { db, saveImportedBook } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		const [book] = await db.books.toArray();
		const old = await db.sections
			.where("bookId")
			.equals(book.bookId)
			.sortBy("orderIndex");
		await db.books.update(book.bookId, { parserVersion: "older" });
		await new Promise((resolve) => setTimeout(resolve, 300));
		await saveImportedBook({
			bookId: book.bookId,
			title: book.title,
			images: [],
			sections: [
				{ ...old[0], blocks: [], isEmpty: true },
				{
					...old[0],
					orderIndex: 1,
					title: "Found chapter",
					// Each paragraph in three, as when line breaks are read as such.
					blocks: old[0].blocks.flatMap((block: { inlines: object[] }) => [
						block,
						...["Two.", "Three."].map((words) => ({
							kind: "paragraph",
							inlines: [{ kind: "text", text: words }],
						})),
					]),
				},
				{ ...old[2] },
			],
		});
	});
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		"Found chapter",
	);
	// The same part of the chapter, though the paragraphs count otherwise.
	await expect
		.poll(async () =>
			Math.abs((await topOf(page, "Chapter one, paragraph 20.")) - before),
		)
		.toBeLessThan(200);
});
