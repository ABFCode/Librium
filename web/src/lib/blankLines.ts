import type { BlockPayload } from "./blockText";

// What an empty paragraph means depends on the book. In most, one now and then is
// a pause between two scenes. In others there is one after every paragraph, which
// the reader's own spacing takes care of.

const isBlank = (block: BlockPayload) =>
	!["table", "figure", "hr", "pre"].includes(block.kind) &&
	!block.inlines?.some(
		(inline) => inline.kind === "image" || inline.text?.trim(),
	);

// Without so much as a space in it, a browser gives it no height either.
const isTall = (block: BlockPayload) =>
	block.inlines?.some((inline) => /[\u00a0\u3000\n]/.test(inline.text ?? ""));

/**
 * The blocks not to show, and the ones to leave room above, by their number.
 */
export const readBlankLines = (blocks: BlockPayload[]) => {
	const blank = new Set<number>();
	const pauses = new Map<number, number>();
	let shown = 0;
	let run = 0;
	for (const [i, block] of blocks.entries()) {
		if (block.isHidden) {
			blank.add(i);
			continue;
		}
		if (isBlank(block)) {
			blank.add(i);
			run += isTall(block) ? 1 : 0;
			continue;
		}
		if (run > 0 && shown > 0) {
			pauses.set(i, run);
		}
		shown++;
		run = 0;
	}
	const isEverywhere = pauses.size > 4 && pauses.size > shown * 0.4;
	if (isEverywhere) {
		const runs = [...pauses.values()].sort((a, b) => a - b);
		const usual = runs[runs.length >> 1];
		for (const [i, length] of pauses) {
			if (length <= usual * 2) {
				pauses.delete(i);
			}
		}
	}
	return {
		blank,
		hasPause: (i: number) => pauses.has(i) || Boolean(blocks[i].pause),
	};
};

export type BlankLines = ReturnType<typeof readBlankLines>;

/** A line of signs between two scenes, such as "* * *". */
export const isOrnament = (block: BlockPayload) => {
	const text = block.inlines
		?.map((inline) => inline.text ?? "")
		.join("")
		.trim();
	return (
		block.kind === "paragraph" &&
		Boolean(text) &&
		/^[\s*＊◇◆□■○●☆★※✦✧❖~～=_#•·§♦⁂—–-]{1,200}$/.test(text ?? "") &&
		!/^[—–-]{1,2}$/.test(text ?? "")
	);
};
