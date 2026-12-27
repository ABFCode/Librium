import type { Page } from "@playwright/test";

/** Says which chapter is open, also while the bars are away: aria-valuetext. */
export const chapterLine = (page: Page) =>
	page.getByLabel("Chapter", { exact: true });

export const openPanel = async (
	page: Page,
	tab: "Chapters" | "Search" | "Bookmarks" | "Highlights",
) => {
	if (!(await page.locator(".reader-panel").count())) {
		await page.locator('button[data-tooltip="Chapters"]').click();
	}
	const isSaved = tab === "Bookmarks" || tab === "Highlights";
	await page.getByRole("tab", { name: isSaved ? "Saved" : tab }).click();
	if (isSaved) {
		await page.getByRole("button", { name: tab, exact: true }).click();
	}
};

export const closePanel = (page: Page) =>
	page.getByRole("button", { name: "Close panel" }).click();

export const chooseChapter = async (page: Page, index: number) => {
	await openPanel(page, "Chapters");
	await page.locator(`.reader-panel [data-chapter="${index}"]`).click();
	// A phone closes it by itself.
	if (await page.locator(".reader-panel").count()) {
		await closePanel(page);
	}
};

export const searchFor = async (page: Page, words: string) => {
	await openPanel(page, "Search");
	await page.getByLabel("Search the whole book").fill(words);
};
