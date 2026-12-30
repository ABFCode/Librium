import { blocksOf } from "./readerAnchors";

const NAME = "reader-found";
const MOST = 400;

/**
 * Marks a word in a chapter without touching its elements. Browsers that can't
 * do that show the chapter unmarked.
 */
export const markText = (
	container: HTMLElement | null,
	word: string | null,
) => {
	if (!("highlights" in CSS)) {
		return;
	}
	CSS.highlights.delete(NAME);
	const wanted = word?.trim().toLowerCase();
	if (!container || !wanted) {
		return;
	}
	const ranges: Range[] = [];
	for (const block of blocksOf(container)) {
		if (ranges.length >= MOST) break;
		// A word may run through several pieces of text, one of them in italics.
		const nodes: { node: Text; start: number }[] = [];
		const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
		let text = "";
		while (walker.nextNode()) {
			const node = walker.currentNode as Text;
			nodes.push({ node, start: text.length });
			text += node.data;
		}
		text = text.toLowerCase();
		const pointAt = (offset: number) => {
			const piece = nodes.findLast(({ start }) => start <= offset);
			return [piece?.node, offset - (piece?.start ?? 0)] as const;
		};
		for (
			let at = text.indexOf(wanted);
			at >= 0 && ranges.length < MOST;
			at = text.indexOf(wanted, at + wanted.length)
		) {
			const [first, from] = pointAt(at);
			const [last, to] = pointAt(at + wanted.length - 1);
			if (first && last && to < last.length) {
				const range = new Range();
				range.setStart(first, Math.min(from, first.length));
				range.setEnd(last, to + 1);
				ranges.push(range);
			}
		}
	}
	if (ranges.length > 0) {
		CSS.highlights.set(NAME, new Highlight(...ranges));
	}
};
