import type { BlockPayload } from "./blockText";
import type { LocalHighlight } from "./db";
import { type Cleaner, ownWords, shownWords } from "./textRules";

// Words that were marked. Their place counts in the book's own text. When a newer
// parser has cut the book otherwise, or the file was replaced, they are looked for
// near that place.

export type Place = Pick<
	LocalHighlight,
	"fromBlock" | "fromOffset" | "toBlock" | "toOffset"
>;
/** With the words, and some around them, to tell this "Lin" from the others. */
export type Words = Pick<LocalHighlight, "text" | "before" | "after">;
type Picked = { block: number; from: number; to: number };

/** More than this and it is no longer a highlight. The server takes no more either. */
export const LONGEST_HIGHLIGHT = 5_000;
// How far to look, in blocks. Beyond that it is most likely another place.
const NEAR = 400;
const AROUND = 32;

const textOf = (block: BlockPayload | undefined) =>
	(block?.inlines ?? [])
		.map(({ kind, text = "" }) => (kind === "image" ? "" : text))
		.join("");
const plain = (text: string) => text.replace(/\s+/g, " ").trim();

/** A line for each block. A line break within one is a space here. */
const linesAt = (blocks: BlockPayload[], place: Place) => {
	const lines: string[] = [];
	for (let i = place.fromBlock; i <= place.toBlock; i++) {
		const text = textOf(blocks[i]);
		lines.push(
			text
				.slice(
					i === place.fromBlock ? place.fromOffset : 0,
					i === place.toBlock ? place.toOffset : text.length,
				)
				.replace(/\s/g, " "),
		);
	}
	return lines;
};
const around = (blocks: BlockPayload[], place: Place) => ({
	before: textOf(blocks[place.fromBlock])
		.slice(0, place.fromOffset)
		.slice(-AROUND),
	after: textOf(blocks[place.toBlock]).slice(
		place.toOffset,
		place.toOffset + AROUND,
	),
});

/** From what is selected on the page to a place in the book's own words. */
export const placeOf = (
	blocks: BlockPayload[],
	cleaner: Cleaner,
	picked: Picked[],
): (Place & Words) | null => {
	const [first] = picked;
	const last = picked.at(-1);
	if (!first || !last || !blocks[first.block] || !blocks[last.block]) {
		return null;
	}
	const place = {
		fromBlock: first.block,
		fromOffset: ownWords(blocks[first.block], cleaner, first).from,
		toBlock: last.block,
		toOffset: ownWords(blocks[last.block], cleaner, last).to,
	};
	const text = linesAt(blocks, place).join("\n");
	return text.trim() ? { ...place, ...around(blocks, place), text } : null;
};

const isLetter = (sign: string | undefined) =>
	Boolean(sign && /[\p{L}\p{N}]/u.test(sign));
/** Where these words stand in a text, whatever spaces are between them. */
const patternFor = (words: string) => {
	const pattern = plain(words)
		.split(" ")
		.map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"))
		.join("\\s+");
	return new RegExp(pattern, "gu");
};
const findIn = (text: string, pattern: RegExp) =>
	[...text.matchAll(pattern)].map(({ 0: found, index }) => ({
		from: index,
		to: index + found.length,
	}));
/** Signs that are the same, from the words outwards. */
const alike = (a: string, b: string, isBefore: boolean) => {
	const [x, y] = [a, b].map((text) => {
		const signs = [...text.replace(/\s+/g, " ")];
		return isBefore ? signs.reverse() : signs;
	});
	const end = x.findIndex((sign, i) => sign !== y[i]);
	return end < 0 ? x.length : end;
};

/** Where it is now. Null when its words are no longer there. */
export const findHighlight = (
	blocks: BlockPayload[],
	highlight: Place & Words,
): Place | null => {
	const lines = highlight.text.split("\n").filter((line) => line.trim());
	const isSame = (place: Place) => {
		const there = linesAt(blocks, place).filter((line) => line.trim());
		return (
			there.length === lines.length &&
			there.every((line, i) => plain(line) === plain(lines[i]))
		);
	};
	if (lines.length === 0) {
		return null;
	}
	const { before = "", after = "" } = highlight;
	const known = (place: Place) => {
		const now = around(blocks, place);
		return alike(before, now.before, true) + alike(after, now.after, false);
	};
	if (
		isSame(highlight) &&
		(!before && !after ? true : known(highlight) > 0 || lines.length > 1)
	) {
		return highlight;
	}

	const firstLine = patternFor(lines[0]);
	const lastLine =
		lines.length === 1 ? firstLine : patternFor(lines[lines.length - 1]);
	const placesAt = (at: number): Place[] => {
		const text = textOf(blocks[at]);
		if (lines.length === 1) {
			return findIn(text, firstLine)
				.filter(
					({ from, to }) =>
						// Not a part of a longer word, unless it was one before.
						(!isLetter(text[from]) ||
							!isLetter(text[from - 1]) ||
							isLetter(before.at(-1))) &&
						(!isLetter(text[to - 1]) ||
							!isLetter(text[to]) ||
							isLetter(after[0])),
				)
				.map(({ from, to }) => ({
					fromBlock: at,
					fromOffset: from,
					toBlock: at,
					toOffset: to,
				}));
		}
		// The end of this block, those after it, and the beginning of the last.
		const start = findIn(text, firstLine).find(
			({ to }) => !text.slice(to).trim(),
		);
		let last = at;
		for (let n = 1; start && n < lines.length; n++) {
			do {
				last++;
			} while (last < blocks.length && !textOf(blocks[last]).trim());
		}
		const end =
			start && blocks[last]
				? findIn(textOf(blocks[last]), lastLine).find(
						({ from }) => !textOf(blocks[last]).slice(0, from).trim(),
					)
				: undefined;
		const place = start &&
			end && {
				fromBlock: at,
				fromOffset: start.from,
				toBlock: last,
				toOffset: end.to,
			};
		return place && isSame(place) ? [place] : [];
	};

	let best: { place: Place; score: number } | null = null;
	const { fromBlock, fromOffset } = highlight;
	// Look nearest first, preferring the earlier block on an equal score.
	// Once all context and the offset match, no more distant match can win.
	const maximum =
		(alike(before, before, true) + alike(after, after, false)) * 1000 +
		NEAR +
		1;
	for (let distance = 0; distance <= NEAR; distance++) {
		for (const at of distance === 0
			? [fromBlock]
			: [fromBlock - distance, fromBlock + distance]) {
			if (at < 0 || at >= blocks.length) continue;
			for (const place of placesAt(at)) {
				const score =
					known(place) * 1000 +
					(place.fromOffset === fromOffset ? NEAR + 1 : 0) -
					distance;
				if (score === maximum - distance) return place;
				if (!best || score > best.score) best = { place, score };
			}
		}
	}
	return best?.place ?? null;
};

/** Each block's part of it, counted in the text as it is shown. */
export const partsOf = (
	blocks: BlockPayload[],
	cleaner: Cleaner,
	place: Place,
): Picked[] => {
	const parts: Picked[] = [];
	for (let i = place.fromBlock; i <= place.toBlock; i++) {
		const block = blocks[i];
		const { length } = textOf(block);
		const from = i === place.fromBlock ? place.fromOffset : 0;
		const to = i === place.toBlock ? place.toOffset : length;
		if (block && to > from) {
			const shown = shownWords(block, cleaner, { from, to });
			if (shown.to > shown.from) {
				parts.push({ block: i, ...shown });
			}
		}
	}
	return parts;
};

/** The words as they are shown, a line for each block that has any. */
export const shownText = ({ text }: { text: string }, cleaner: Cleaner) => {
	const lines = text.split("\n").filter((line) => line.trim());
	const shown = lines.filter((line) => !cleaner.hides(line));
	// Only as a line of its own is it left out. Here it is part of one.
	return (shown.length > 0 ? shown : lines)
		.map((line) => cleaner.text(line).trim())
		.join("\n");
};

export const inOrder = (a: LocalHighlight, b: LocalHighlight) =>
	a.sectionIndex - b.sectionIndex ||
	a.fromBlock - b.fromBlock ||
	a.fromOffset - b.fromOffset ||
	a.createdAt - b.createdAt;

/** All of a book's as a text file, in the form that most note apps read. */
export const asMarkdown = (
	book: { title: string; author?: string },
	// chapterId: two chapters can have the same name.
	highlights: {
		chapter: string;
		chapterId: number;
		text: string;
		note?: string;
	}[],
) => {
	const lines = [`# ${inlineSafe(book.title)}`];
	if (book.author) {
		lines.push(inlineSafe(book.author));
	}
	let chapter: number | undefined;
	for (const highlight of highlights) {
		if (highlight.chapterId !== chapter) {
			chapter = highlight.chapterId;
			lines.push(`## ${inlineSafe(highlight.chapter)}`);
		}
		lines.push(
			highlight.text
				.split("\n")
				.map((line) => `> ${safe(line)}`)
				.join("\n>\n"),
		);
		if (highlight.note?.trim()) {
			lines.push(
				highlight.note
					.trim()
					.split("\n")
					// It can have a list or bold words, but no heading or rule.
					.map((line) =>
						line.replace(/^(\s*)(#{1,6}\s|[-=*_]{3,}\s*$)/, "$1\\$2"),
					)
					.join("\n"),
			);
		}
	}
	return `${lines.join("\n\n")}\n`;
};
// What a note app would take for a list, a heading or bold.
const inlineSafe = (text: string) =>
	text.replace(/\s+/g, " ").replace(/([\\`*_[\]<>])/g, "\\$1");
const safe = (text: string) =>
	inlineSafe(text)
		.replace(/^(#{1,6} |[-+] |[-=]{3,}\s*$)/, "\\$1")
		.replace(/^(\d+)([.)] )/, "$1\\$2");

/** A name that every system takes for a file. */
export const fileNameOf = (title: string) =>
	`${title
		.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80)} highlights.md`;
