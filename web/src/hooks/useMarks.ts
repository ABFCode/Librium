import { type RefObject, useEffect, useMemo } from "react";
import type { HighlightColor } from "../../convex/highlightColor";
import type { BlockPayload } from "../lib/blockText";
import type { LocalHighlight } from "../lib/db";
import { findHighlight, partsOf } from "../lib/highlights";
import { blockAt } from "../lib/readerAnchors";
import type { Cleaner } from "../lib/textRules";

export const COLORS: HighlightColor[] = ["amber", "moss", "sky", "rose"];
const NOTED = "reader-mark-noted";

/** From here to there in a block's text, as the browser counts it. */
export const rangeIn = (element: Element, from: number, to: number) => {
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	let at = 0;
	let hasStart = false;
	while (walker.nextNode()) {
		const node = walker.currentNode as Text;
		const end = at + node.length;
		if (!hasStart && from < end) {
			range.setStart(node, from - at);
			hasStart = true;
		}
		if (hasStart && to <= end) {
			range.setEnd(node, to - at);
			return range;
		}
		at = end;
	}
	return null;
};

type Part = { block: number; from: number; to: number };
export type Mark = { highlight: LocalHighlight; parts: Part[] };

type UseMarksArgs = {
	container: RefObject<HTMLElement | null>;
	// Of the section that is on the page.
	highlights: LocalHighlight[] | undefined;
	blocks: BlockPayload[];
	cleaner: Cleaner;
	// Changes when other blocks are drawn.
	drawn: string;
};

/**
 * Paints the highlights over the text, without touching its elements. Browsers that
 * can't do that show them in the list only.
 */
export const useMarks = ({
	container,
	highlights,
	blocks,
	cleaner,
	drawn,
}: UseMarksArgs): Mark[] => {
	const marks = useMemo(
		() =>
			(highlights ?? []).flatMap((highlight) => {
				const place =
					blocks.length > 0 ? findHighlight(blocks, highlight) : null;
				return place
					? [{ highlight, parts: partsOf(blocks, cleaner, place) }]
					: [];
			}),
		[highlights, blocks, cleaner],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: paints what is drawn by now
	useEffect(() => {
		if (!("highlights" in CSS) || !container.current) {
			return;
		}
		const root = container.current;
		const byName = new Map<string, Range[]>();
		const paint = (name: string, range: Range) => {
			const ranges = byName.get(name);
			if (ranges) {
				ranges.push(range);
			} else {
				byName.set(name, [range]);
			}
		};
		for (const { highlight, parts } of marks) {
			for (const { block, from, to } of parts) {
				const element = blockAt(root, block);
				const range = element && rangeIn(element, from, to);
				if (range) {
					paint(`reader-mark-${highlight.color}`, range);
					if (highlight.note) {
						paint(NOTED, range);
					}
				}
			}
		}
		for (const [name, ranges] of byName) {
			CSS.highlights.set(name, new Highlight(...ranges));
		}
		return () => {
			for (const name of byName.keys()) {
				CSS.highlights.delete(name);
			}
		};
	}, [marks, drawn, container]);
	return marks;
};

/** The highlight at a place on the screen, the last one made if there are several. */
export const markAt = (marks: Mark[], x: number, y: number) => {
	const at = document.caretPositionFromPoint?.(x, y);
	const old = at ? null : document.caretRangeFromPoint?.(x, y);
	const [node, offset] = at
		? [at.offsetNode, at.offset]
		: [old?.startContainer, old?.startOffset ?? 0];
	const element = node?.parentElement?.closest("[data-chunk-index]");
	if (!node || !element) {
		return undefined;
	}
	const range = document.createRange();
	range.selectNodeContents(element);
	range.setEnd(node, offset);
	const place = range.toString().length;
	const block = Number(element.getAttribute("data-chunk-index"));
	// The last one made, of those that are there. A tap beside the last word of a
	// line is at its end as well, and between two it is at both.
	for (const mark of [...marks].reverse()) {
		for (const part of mark.parts) {
			if (part.block !== block || part.from > place || place > part.to) {
				continue;
			}
			const boxes = [
				...(rangeIn(element, part.from, part.to)?.getClientRects() ?? []),
			];
			const isOnIt = boxes.some(
				(rect) =>
					x >= rect.left - 1 &&
					x <= rect.right + 1 &&
					y >= rect.top - 6 &&
					y <= rect.bottom + 6,
			);
			if (isOnIt) {
				return {
					...mark,
					top: boxes[0].top,
					bottom: boxes[boxes.length - 1].bottom,
				};
			}
		}
	}
	return undefined;
};
