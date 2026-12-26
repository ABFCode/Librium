import { isOrnament } from "./blankLines";
import { type BlockPayload, blockToText } from "./blockText";

// A very long chapter is drawn in pieces, the one with the place first. All of it
// would keep a phone busy for seconds. Every other chapter is one piece.

const LONG = 150_000;
const SIZE = 50_000;

export type Sheets = {
	// The first block of each, and how long its text is.
	starts: number[];
	sizes: number[];
};

/** whole: what comes before this block, up to the title, stays in one piece. */
export const sheetsOf = (
	blocks: BlockPayload[],
	{ from, to, whole = from }: { from: number; to: number; whole?: number },
	hasPause: (block: number) => boolean,
): Sheets => {
	const lengths = blocks
		.slice(from, to)
		.map((block) => blockToText(block).length);
	let left = lengths.reduce((sum, length) => sum + length, 0);
	const sheets: Sheets = { starts: [from], sizes: [0] };
	const isLong = left > LONG;
	for (const [n, length] of lengths.entries()) {
		const i = from + n;
		const [block, above] = [blocks[i], blocks[i - 1]];
		const size = sheets.sizes[sheets.sizes.length - 1];
		// Between two scenes if there is a break nearby. Never within a list, or
		// between a heading and its text.
		const isBreak =
			hasPause(i) || block.kind === "heading" || isOrnament(block);
		const canCut =
			n > 0 &&
			i > whole &&
			block.kind !== "list_item" &&
			above.kind !== "heading";
		if (
			isLong &&
			canCut &&
			size > SIZE * (isBreak ? 0.7 : 1.2) &&
			left > SIZE * 0.4
		) {
			sheets.starts.push(i);
			sheets.sizes.push(0);
		}
		sheets.sizes[sheets.sizes.length - 1] += length;
		left -= length;
	}
	return sheets;
};

export const sheetAt = ({ starts }: Sheets, block: number) =>
	Math.max(
		0,
		starts.findLastIndex((start) => start <= block),
	);

/** How many pages each sheet has in this layout, as far as they were drawn. */
export type PageCounts = { layout: string; counts: number[]; rate: number };

/** The pages before a sheet, and in the whole chapter. Partly a guess. */
export const pagesAround = (
	{ sizes }: Sheets,
	{ counts, rate }: PageCounts,
	sheet: number,
) => {
	const pages = sizes.map(
		(size, i) => counts[i] ?? Math.max(1, Math.round(size * rate)),
	);
	const sum = (list: number[]) => list.reduce((all, count) => all + count, 0);
	return {
		before: sum(pages.slice(0, sheet)),
		all: sum(pages),
		isGuess: sizes.some((_, i) => counts[i] === undefined),
	};
};
