import type { PlaceMark } from "../../convex/placeMark";
import type { BlockPayload } from "./blockText";

// A saved place is found again by the words that stood there, when the text on this
// device is another edition than the one it was counted in. See convex/edition.ts.

export type Section = {
	orderIndex: number;
	title: string;
	blocks?: unknown[];
};
export type Found = {
	sectionIndex: number;
	blockIndex: number;
	// Otherwise it is the chapter of that name, or as far into the book.
	isExact: boolean;
	// How much of this text comes before it.
	progress: number;
};

// How much of the words is kept, and of what stands around them.
const WORDS = 80;
const AROUND = 40;
// This many letters are hardly ever the same by chance.
const SURE = 20;
const LIKELY = 12;

const SIGNS: Record<string, string> = {
	"\u2018": "'",
	"\u2019": "'",
	"\u201c": '"',
	"\u201d": '"',
	"\u2026": "...",
};
/** As it is compared: without what an edition changes for its looks. */
const plain = (text: string) =>
	text
		.replace(/[\u2018\u2019\u201c\u201d\u2026]/g, (sign) => SIGNS[sign])
		.replace(/\s+/g, " ")
		.trim();
export const wordsOf = (block: BlockPayload | undefined) =>
	(block?.inlines ?? [])
		.map(({ kind, text = "" }) => (kind === "image" ? "" : text))
		.join("");

/** What stands in front of a block, and behind it, in the same section. */
const beside = (blocks: unknown[], from: number, by: 1 | -1) => {
	let words = "";
	for (let i = from + by; blocks[i] && words.length < AROUND; i += by) {
		const text = plain(wordsOf(blocks[i] as BlockPayload));
		if (text) {
			words = by > 0 ? `${words} ${text}`.trim() : `${text} ${words}`.trim();
		}
	}
	return by > 0 ? words.slice(0, AROUND) : words.slice(-AROUND);
};

/** The words at a block, or at the next one that has any. */
export const wordsAt = (
	blocks: unknown[],
	blockIndex: number,
): Pick<PlaceMark, "text" | "before" | "after"> => {
	const hasWords = (i: number) =>
		Boolean(wordsOf(blocks[i] as BlockPayload).trim());
	let at = Math.min(Math.max(blockIndex, 0), Math.max(blocks.length - 1, 0));
	while (at < blocks.length && !hasWords(at)) {
		at++;
	}
	if (at === blocks.length) {
		return { text: "", before: beside(blocks, at, -1), after: "" };
	}
	const text = plain(wordsOf(blocks[at] as BlockPayload));
	return {
		text: text.slice(0, WORDS),
		before: beside(blocks, at, -1),
		after: `${text.slice(WORDS)} ${beside(blocks, at, 1)}`
			.trim()
			.slice(0, AROUND),
	};
};

/** How many letters are the same, from the words outwards. */
const alike = (a: string, b: string, isBefore: boolean) => {
	const length = Math.min(a.length, b.length);
	let same = 0;
	while (
		same < length &&
		(isBefore
			? a[a.length - 1 - same] === b[b.length - 1 - same]
			: a[same] === b[same])
	) {
		same++;
	}
	return same;
};

/** A section as one line, with where each block begins in it. */
type Line = { text: string; starts: number[]; section: Section };
const lineOf = (section: Section): Line => {
	const starts: number[] = [];
	const parts: string[] = [];
	let length = 0;
	for (const block of section.blocks ?? []) {
		starts.push(length);
		const text = plain(wordsOf(block as BlockPayload));
		if (text) {
			parts.push(text);
			length += text.length + 1;
		}
	}
	return { text: parts.join(" "), starts, section };
};
/** The block that a letter stands in. Of several that begin there, the last. */
const blockAt = ({ starts }: Line, letter: number) => {
	let low = 0;
	let high = starts.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (starts[middle] <= letter) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}
	return Math.max(0, low - 1);
};

type Spot = { line: Line; at: number };
type Hit = Spot & { known: number };
// So many are searched one by one.
const FEW = 3;
// The same words again and again: what stands around them has been seen by then.
const MOST_HITS = 2000;

/** Everywhere that some words stand. */
const spotsOf = (lines: Line[], words: string): Spot[] => {
	const spots: Spot[] = [];
	for (const line of lines) {
		for (
			let at = line.text.indexOf(words);
			at >= 0 && spots.length < MOST_HITS;
			at = line.text.indexOf(words, at + 1)
		) {
			spots.push({ line, at });
		}
	}
	return spots;
};

// Letters that are looked at together. Shorter words are searched one by one.
const WINDOW = 12;
const BASE = 257;
/** A number for the first letters of some words. */
const signOf = (text: string) => {
	let sign = 0;
	for (let i = 0; i < WINDOW; i++) {
		sign = (Math.imul(sign, BASE) + text.charCodeAt(i)) | 0;
	}
	return sign;
};
/**
 * The same for many words in one go. Hundreds of highlights in a book of thousands of
 * chapters would otherwise be as many searches through all of it.
 */
const spotsOfAll = (lines: Line[], all: Set<string>) => {
	const spots = new Map<string, Spot[]>();
	const bySign = new Map<number, string[]>();
	const isLikely = new Uint8Array(1 << 18);
	for (const words of all) {
		if (words.length < WINDOW) {
			spots.set(words, words ? spotsOf(lines, words) : []);
			continue;
		}
		spots.set(words, []);
		const sign = signOf(words);
		bySign.set(sign, [...(bySign.get(sign) ?? []), words]);
		isLikely[sign >>> 14] = 1;
	}
	let first = 1;
	for (let i = 1; i < WINDOW; i++) {
		first = Math.imul(first, BASE);
	}
	for (const line of bySign.size > 0 ? lines : []) {
		const { text } = line;
		if (text.length < WINDOW) {
			continue;
		}
		let sign = signOf(text);
		for (let at = 0; ; at++) {
			if (isLikely[sign >>> 14]) {
				for (const words of bySign.get(sign) ?? []) {
					const some = spots.get(words);
					if (some && some.length < MOST_HITS && text.startsWith(words, at)) {
						some.push({ line, at });
					}
				}
			}
			if (at + WINDOW >= text.length) {
				break;
			}
			sign =
				(Math.imul(sign - Math.imul(text.charCodeAt(at), first), BASE) +
					text.charCodeAt(at + WINDOW)) |
				0;
		}
	}
	return spots;
};

/** With how much around them is the same. */
const hitsAt = (
	spots: Spot[],
	words: string,
	before: string,
	after: string,
): Hit[] =>
	spots.map(({ line, at }) => {
		const end = at + words.length;
		return {
			line,
			at,
			known:
				alike(before, line.text.slice(0, at).trimEnd().slice(-AROUND), true) +
				alike(after, line.text.slice(end, end + AROUND + 1).trimStart(), false),
		};
	});

/** Finds places by their words, each as well as it can be. */
export const findPlaces = (
	sections: Section[],
	marks: PlaceMark[],
): (Found | null)[] => {
	const lines = sections.filter(({ blocks }) => blocks?.length).map(lineOf);
	if (lines.length === 0) {
		return marks.map(() => null);
	}
	const byTitle = new Map<string, Line[]>();
	const begins = new Map<Line, number>();
	let all = 0;
	for (const line of lines) {
		const title = plain(line.section.title);
		byTitle.set(title, [...(byTitle.get(title) ?? []), line]);
		begins.set(line, all);
		all += line.text.length + 1;
	}
	const shareOf = ({ line, at }: Spot) => ((begins.get(line) ?? 0) + at) / all;
	const found = (line: Line, at: number, isExact: boolean): Found => ({
		sectionIndex: line.section.orderIndex,
		blockIndex: blockAt(line, at),
		isExact,
		progress: shareOf({ line, at }),
	});
	const wanted = marks.map((mark) => {
		const [words, before, after] = [mark.text, mark.before, mark.after].map(
			plain,
		);
		const half = words.length >> 1;
		return {
			words,
			before,
			after,
			parts: [words.slice(0, half), words.slice(half)],
		};
	});
	const known =
		marks.length > FEW
			? spotsOfAll(
					lines,
					new Set(
						wanted.flatMap(({ words, before, after, parts }) => [
							words,
							before,
							after,
							...parts,
						]),
					),
				)
			: null;
	const everywhere = (text: string) => known?.get(text) ?? spotsOf(lines, text);

	return marks.map((mark, i) => {
		const { words, before, after, parts } = wanted[i];
		const { progress } = mark;
		const title = plain(mark.chapter ?? "");
		const named = (title && byTitle.get(title)) || [];
		/**
		 * The one that most of what stands around it speaks for. isPart: these are not
		 * all of the words, so there has to be no doubt.
		 */
		const look = (
			text: string,
			front: string,
			behind: string,
			isPart = false,
		) => {
			if (!text) {
				return null;
			}
			const around = front.length + behind.length;
			const room = isPart ? around : Math.min(LIKELY, around);
			const isSure = (hit: Hit, [, second]: Hit[]) =>
				isPart
					? hit.known >= room &&
						text.length + room >= SURE * 2 &&
						second?.known !== hit.known
					: (room > 0 && hit.known >= room) || (text.length >= SURE && !second);
			for (const some of [named, lines]) {
				// Alone in its chapter is not alone in the book.
				if (some === named && (isPart || room === 0)) {
					continue;
				}
				const hits = hitsAt(
					some === named ? spotsOf(named, text) : everywhere(text),
					text,
					front,
					behind,
				).sort(
					(a, b) =>
						b.known - a.known ||
						Math.abs(shareOf(a) - progress) - Math.abs(shareOf(b) - progress),
				);
				if (hits[0] && isSure(hits[0], hits)) {
					return hits[0];
				}
			}
			return null;
		};
		const whole = look(words, before, after);
		if (whole) {
			return found(whole.line, whole.at, true);
		}
		// The words were changed. Some of them, or what stands beside them.
		const start = look(parts[0], before, "", true);
		if (start) {
			return found(start.line, start.at, true);
		}
		const end = look(parts[1], "", after, true);
		if (end) {
			return found(end.line, end.at, true);
		}
		// What comes after the words before it, or stands right above those after it.
		const last = look(before, "", "", true);
		if (last) {
			return found(last.line, last.at + before.length + 1, true);
		}
		const next = look(after, "", "", true);
		if (next) {
			return found(next.line, Math.max(0, next.at - 2), true);
		}
		// Gone. The chapter of that name, if there is only one, or as far into the book.
		const goal = Math.min(Math.max(progress, 0), 1) * all;
		const line =
			named.length === 1
				? named[0]
				: (lines.findLast((one) => (begins.get(one) ?? 0) <= goal) ?? lines[0]);
		const into = goal - (begins.get(line) ?? 0);
		const isNear = into >= 0 && into < line.text.length;
		return found(line, isNear ? into : 0, false);
	});
};
