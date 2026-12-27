import { expect, type Page, test } from "@playwright/test";
import { chapterLine, closePanel, openPanel, searchFor } from "./reader";
import { openNewBook, text } from "./readerFixture";

// A correction changes what is shown all through a book, here and on other devices.

/** Selects words in the text, as a mouse or a finger would. */
const select = (page: Page, words: string) =>
	text(page).evaluate((root, words) => {
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		while (walker.nextNode()) {
			const node = walker.currentNode as Text;
			const at = node.data.indexOf(words);
			if (at >= 0 && node.parentElement?.closest("[data-chunk-index]")) {
				getSelection()?.setBaseAndExtent(node, at, node, at + words.length);
				return;
			}
		}
		throw new Error(`"${words}" isn't on the page`);
	}, words);
const bar = (page: Page) =>
	page.getByRole("toolbar", { name: "Selected text" });
const sheet = (page: Page) => page.getByRole("region", { name: "Corrections" });

test("a wrong word is corrected in the whole book, and can be put back", async ({
	page,
	browser,
}) => {
	test.setTimeout(60_000);
	const email = await openNewBook(page, "Wrong Words");
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Fixture/);
	await select(page, "Steady prose");
	await bar(page).getByRole("button", { name: "Correct" }).click();
	const form = sheet(page);
	await expect(form.getByLabel("In the book")).toHaveValue("Steady prose");
	await form.getByLabel("Show instead").fill("Restless verse");
	const places = form.getByRole("status");
	await expect(places).toContainText(/In \d+ places of this book/);
	await form.getByRole("button", { name: "Correct", exact: true }).click();
	await expect(text(page)).toContainText("Restless verse to give");
	await expect(text(page)).not.toContainText("Steady prose");

	// Also in a chapter's name, and the search finds what is shown.
	await page.getByRole("button", { name: "Text and page" }).click();
	await page.getByRole("button", { name: /Corrections to the text/ }).click();
	await form.getByRole("button", { name: "Add a correction" }).click();
	await form.getByLabel("In the book").fill("Middle");
	await form.getByLabel("Show instead").fill("Heart of It");
	await form.getByRole("button", { name: "Correct", exact: true }).click();
	await openPanel(page, "Chapters");
	await expect(page.locator(".reader-panel [data-chapter='1']")).toContainText(
		"The Heart of It",
	);
	await searchFor(page, "restless verse");
	await expect(page.locator(".reader-hit mark").first()).toHaveText(
		"Restless verse",
	);
	// With the search open, selected words are looked for there.
	await select(page, "Restless verse");
	await bar(page).getByRole("button", { name: "Search" }).click();
	await expect(page.getByLabel("Search the whole book")).toHaveValue(
		"Restless verse",
	);
	await closePanel(page);

	// Another device has it from the start, also when it opens the book offline.
	const other = await browser.newContext();
	const second = await other.newPage();
	await second.goto("/sign-in");
	await second.getByPlaceholder("Email").fill(email);
	await second.getByPlaceholder("Password").fill("e2e-password-123");
	await second.getByRole("button", { name: "Sign in" }).click();
	await second.waitForURL("**/library", { timeout: 20_000 });
	await second
		.locator(".book-card", { hasText: "Wrong Words" })
		.getByRole("link")
		.first()
		.click();
	await expect(text(second)).toContainText("Restless verse", {
		timeout: 20_000,
	});

	// What is selected there is corrected already. That leads to the correction.
	await select(second, "Restless verse");
	await bar(second).getByRole("button", { name: "Correct" }).click();
	await expect(sheet(second).getByLabel("In the book")).toHaveValue(
		"Steady prose",
	);
	await sheet(second).getByRole("button", { name: "Delete" }).click();
	await expect(text(second)).toContainText("Steady prose");
	await expect(text(page)).toContainText("Steady prose", { timeout: 15_000 });
	await other.close();
});

test("a line is left out wherever it stands, until it is turned off", async ({
	page,
}) => {
	await openNewBook(page, "Left Out");
	const line = "Chapter one, paragraph 3. Steady prose";
	const whole = await text(page)
		.locator("[data-chunk-index]", { hasText: line })
		.innerText();
	await select(page, whole);
	await bar(page).getByRole("button", { name: "Correct" }).click();
	await sheet(page).getByRole("button", { name: "Leave out the line" }).click();
	await expect(sheet(page).getByRole("status")).toContainText("In 1 place");
	await sheet(page)
		.getByRole("button", { name: "Leave out", exact: true })
		.click();
	await expect(text(page)).not.toContainText(line);
	await expect(text(page)).toContainText("Chapter one, paragraph 4.");

	await page.getByRole("button", { name: "Text and page" }).click();
	await page.getByRole("button", { name: /Corrections to the text/ }).click();
	await sheet(page).getByRole("switch").click();
	await expect(text(page)).toContainText(line);
});
