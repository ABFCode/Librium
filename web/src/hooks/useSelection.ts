import { type RefObject, useCallback, useEffect, useState } from "react";
import { blocksOf } from "../lib/readerAnchors";

/** A part of a block, counted in its text as it is shown. */
export type Picked = { block: number; from: number; to: number };
export type Selected = {
	text: string;
	blocks: Picked[];
	// The whole of a single one.
	isWhole: boolean;
	// Where it is on the screen.
	top: number;
	bottom: number;
	middle: number;
};

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

const lengthBefore = (element: Element, node: Node, offset: number) => {
	const range = document.createRange();
	range.selectNodeContents(element);
	range.setEnd(node, offset);
	return range.toString().length;
};

const read = (container: HTMLElement): Selected | null => {
	const selection = getSelection();
	const text = selection?.toString().trim();
	if (!selection || !text || selection.rangeCount === 0) {
		return null;
	}
	const range = selection.getRangeAt(0);
	if (!container.contains(range.commonAncestorContainer)) {
		return null;
	}
	const blocks: Picked[] = [];
	let isWhole = false;
	for (const element of blocksOf(container)) {
		if (!range.intersectsNode(element)) {
			continue;
		}
		const length = element.textContent?.length ?? 0;
		const from = element.contains(range.startContainer)
			? lengthBefore(element, range.startContainer, range.startOffset)
			: 0;
		const to = element.contains(range.endContainer)
			? lengthBefore(element, range.endContainer, range.endOffset)
			: length;
		if (to > from) {
			const block = Number(element.getAttribute("data-chunk-index"));
			blocks.push({ block, from, to });
			isWhole =
				plain(element.textContent ?? "") === plain(text) &&
				!element.querySelector("img");
		}
	}
	const boxes = [...range.getClientRects()].filter(({ width }) => width > 0);
	const [first] = boxes;
	const last = boxes.at(-1);
	if (!first || !last) {
		return null;
	}
	return {
		text,
		blocks,
		isWhole: isWhole && blocks.length === 1,
		top: first.top,
		bottom: last.bottom,
		middle: first === last ? first.left + first.width / 2 : innerWidth / 2,
	};
};

/** What is selected in an element, once the finger or the mouse rests. */
export const useSelection = (container: RefObject<HTMLElement | null>) => {
	const [selected, setSelected] = useState<Selected | null>(null);
	useEffect(() => {
		let timer: number | undefined;
		let isPressed = false;
		const look = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				if (!isPressed) {
					setSelected(container.current && read(container.current));
				}
			}, 120);
		};
		// A finger that drags the handles of a selection sends no events for it.
		const press = ({ pointerType }: PointerEvent) => {
			isPressed = pointerType === "mouse";
		};
		const lift = () => {
			isPressed = false;
			look();
		};
		document.addEventListener("selectionchange", look);
		document.addEventListener("pointerdown", press);
		document.addEventListener("pointerup", lift);
		document.addEventListener("pointercancel", lift);
		document.addEventListener("scroll", look, { capture: true, passive: true });
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("selectionchange", look);
			document.removeEventListener("pointerdown", press);
			document.removeEventListener("pointerup", lift);
			document.removeEventListener("pointercancel", lift);
			document.removeEventListener("scroll", look, { capture: true });
		};
	}, [container]);
	const clear = useCallback(() => {
		getSelection()?.removeAllRanges();
		// Not only when the browser tells of it.
		setSelected(null);
	}, []);
	return { selected, clear };
};
