// A place in a chapter that doesn't depend on the layout: a block, and how far into
// it (0 to 1). It is the same on every screen, at every text size, and whether the
// chapter scrolls or is turned page by page. Saved places, bookmarks and search
// results all go through here.

export const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);

export type Place = { blockIndex: number; fraction: number };

export type Anchor = Place & {
	// How far through the whole section, so that a part of one counts. 1 at the end.
	sectionFraction: number;
};

/** What the text on the page is of its section, which may have more. */
export type TextRange = {
	// The blocks of the section that can be seen, by number.
	shown: number[];
	// The chapter's first block, and the first after it.
	from: number;
	to: number;
	// Whether the chapter begins and ends on the page.
	hasStart: boolean;
	hasEnd: boolean;
};

const isPaged = (container: HTMLElement) =>
	container.dataset.layout === "pages";

// React changes the rendered slice as we scroll. Cache the elements in reading
// order, never their text or geometry (fonts and images can still move them).
const rendered = new WeakMap<
	HTMLElement,
	{ blocks: readonly HTMLElement[]; observer: MutationObserver }
>();

export const blocksOf = (container: HTMLElement): readonly HTMLElement[] => {
	const cached = rendered.get(container);
	// A layout effect can run before mutation callbacks are delivered.
	if (cached && !cached.observer.takeRecords().length) {
		return cached.blocks;
	}
	const blocks = Array.from(
		container.querySelectorAll<HTMLElement>("[data-chunk-index]"),
	);
	const observer =
		cached?.observer ??
		new MutationObserver(() => {
			observer.disconnect();
			rendered.delete(container);
		});
	observer.observe(container, {
		childList: true,
		subtree: true,
		attributeFilter: ["data-chunk-index"],
	});
	rendered.set(container, { blocks, observer });
	return blocks;
};

const indexOf = (block: HTMLElement) => Number(block.dataset.chunkIndex ?? 0);

/** Where the view is: down the chapter, or along its pages. */
export const offsetOf = (container: HTMLElement) =>
	isPaged(container) ? container.scrollLeft : container.scrollTop;

export const moveTo = (
	container: HTMLElement,
	offset: number,
	behavior: ScrollBehavior = "instant",
) =>
	container.scrollTo({
		[isPaged(container) ? "left" : "top"]: offset,
		behavior,
	});

export const pageWidth = (container: HTMLElement) =>
	container.getBoundingClientRect().width || 1;

// Text begins below the bar on top, not at the edge of the window.
const readingLine = (container: HTMLElement) => {
	const inset = Number.parseFloat(getComputedStyle(container).scrollPaddingTop);
	return Number.isFinite(inset) ? inset : 0;
};

/** The pieces of a block, one for each column it runs through. */
const piecesOf = (container: HTMLElement, block: HTMLElement) => {
	const origin = container.getBoundingClientRect().left - container.scrollLeft;
	return Array.from(block.getClientRects(), (rect) => ({
		left: rect.left - origin,
		right: rect.right - origin,
		height: rect.height,
	}));
};

/** The first block that is not over yet. They are in order. */
const firstOpen = <Block>(
	blocks: readonly Block[],
	isOver: (block: Block) => boolean,
) => {
	let low = 0;
	let high = blocks.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (isOver(blocks[middle])) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}
	return low;
};

/** A highlight or spoken sentence needs the exact block, even across gaps. */
export const blockAt = (container: HTMLElement, index: number) => {
	const blocks = blocksOf(container);
	const block = blocks[firstOpen(blocks, (item) => indexOf(item) < index)];
	return block && indexOf(block) === index ? block : undefined;
};

/** How far through the section a block is. */
export const shareOf = (shown: number[], block: number, fraction = 0) =>
	clamp01(
		(firstOpen(shown, (index) => index < block) + fraction) /
			(shown.length || 1),
	);

const wholeSection = (container: HTMLElement): TextRange => ({
	shown: blocksOf(container).map(indexOf),
	from: 0,
	to: Number.POSITIVE_INFINITY,
	hasStart: true,
	hasEnd: true,
});

export function findAnchor(
	container: HTMLElement,
	offset = offsetOf(container),
	range = wholeSection(container),
): Anchor {
	const blocks = blocksOf(container);
	const { shown, to, hasStart, hasEnd } = range;
	const first = hasStart || !blocks[0] ? range.from : indexOf(blocks[0]);
	const start: Anchor = {
		blockIndex: first,
		fraction: 0,
		sectionFraction: shareOf(shown, first),
	};
	if (blocks.length === 0 || offset <= 0) {
		return start;
	}
	const at = (i: number, fraction: number, isEnd: boolean): Anchor => {
		const blockIndex = indexOf(blocks[i]);
		return {
			blockIndex,
			fraction,
			// At the end of a chapter it is where the next one begins.
			sectionFraction:
				isEnd && hasEnd
					? shareOf(shown, to)
					: shareOf(shown, blockIndex, fraction),
		};
	};

	if (isPaged(container)) {
		const isEnd = offset + container.clientWidth >= container.scrollWidth - 4;
		const i = firstOpen(blocks, (block) => {
			const last = piecesOf(container, block).at(-1);
			return !last || last.right <= offset + 1;
		});
		if (i === blocks.length) {
			// Only the way to the next chapter is left on this page.
			return at(i - 1, 1, isEnd);
		}
		const pieces = piecesOf(container, blocks[i]);
		const height = (list: typeof pieces) =>
			list.reduce((sum, piece) => sum + piece.height, 0);
		const past = height(pieces.filter((piece) => piece.right <= offset + 1));
		return at(i, clamp01(past / (height(pieces) || 1)), isEnd);
	}

	const line = offset + readingLine(container);
	// The space above the first block belongs to the chapter, not to the block.
	if (line <= blocks[0].offsetTop) {
		return start;
	}
	const isEnd = offset + container.clientHeight >= container.scrollHeight - 4;
	const i = Math.min(
		// A pixel of tolerance, since browsers round where they scroll to.
		firstOpen(
			blocks,
			(block) => block.offsetTop + block.clientHeight <= line + 1,
		),
		blocks.length - 1,
	);
	const { offsetTop, clientHeight } = blocks[i];
	return at(i, clamp01((line - offsetTop) / (clientHeight || 1)), isEnd);
}

/** The last block that can be seen, if only its first line. */
export function lastInView(
	container: HTMLElement,
	offset = offsetOf(container),
): number {
	const blocks = blocksOf(container);
	const end =
		offset +
		(isPaged(container) ? pageWidth(container) : container.clientHeight);
	const next = firstOpen(blocks, (block) =>
		isPaged(container)
			? (piecesOf(container, block)[0]?.left ?? 0) < end - 1
			: block.offsetTop < end,
	);
	return next > 0 ? indexOf(blocks[next - 1]) : 0;
}

/**
 * A place from another device, or from before the book was read again, may count
 * other blocks. Then its share of the chapter says better where it was.
 */
export const settled = (
	shown: number[],
	place: Place & { sectionFraction?: number },
): Place => {
	const { blockIndex, fraction, sectionFraction = 0 } = place;
	// None in old places, and at the end it isn't about the block.
	if (sectionFraction <= 0 || sectionFraction >= 1 || shown.length === 0) {
		return { blockIndex, fraction };
	}
	const share = shareOf(shown, blockIndex, fraction);
	if (Math.abs(share - sectionFraction) < 0.15) {
		return { blockIndex, fraction };
	}
	const wanted = sectionFraction * shown.length;
	const i = Math.floor(wanted);
	return { blockIndex: shown[i], fraction: wanted - i };
};

/** Where to move the view for a place. null if the chapter has no such block. */
export function anchorOffset(
	container: HTMLElement,
	place: Place,
	{ from, hasStart }: Pick<TextRange, "from" | "hasStart"> = {
		from: 0,
		hasStart: true,
	},
): number | null {
	const { blockIndex } = place;
	let { fraction } = place;
	// Also when the first heading is not among the blocks, being the title above.
	if (hasStart && blockIndex <= from && fraction === 0) {
		return 0;
	}
	const blocks = blocksOf(container);
	// Or the next one, if this one is a blank line that isn't shown.
	const at = firstOpen(blocks, (block) => indexOf(block) < blockIndex);
	const block = blocks[at] ?? blocks.at(-1);
	if (!block) {
		return null;
	}
	if (indexOf(block) !== blockIndex) {
		fraction = indexOf(block) < blockIndex ? 1 : 0;
	}
	if (isPaged(container)) {
		const pieces = piecesOf(container, block);
		const height = pieces.reduce((sum, piece) => sum + piece.height, 0);
		// Half a pixel further, to be past the end of the piece before.
		const wanted = clamp01(fraction) * height + 0.5;
		let past = 0;
		const piece =
			pieces.find((candidate) => {
				past += candidate.height;
				return past > wanted;
			}) ?? pieces.at(-1);
		const width = pageWidth(container);
		return piece ? Math.floor((piece.left + 1) / width) * width : null;
	}
	return Math.max(
		0,
		block.offsetTop +
			clamp01(fraction) * block.clientHeight -
			readingLine(container),
	);
}
