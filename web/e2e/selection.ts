import type { Page } from "@playwright/test";
import { text } from "./readerFixture";

/** Selects words in the text, as a mouse or a finger would. */
export const select = (page: Page, words: string) =>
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

export const selectionBar = (page: Page) =>
	page.getByRole("toolbar", { name: "Selected text" });
