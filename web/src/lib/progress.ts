import type { Chapter } from "./chapters";

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);

// What a chapter counts besides its words, so that pictures count for something.
const ANY_CHAPTER = 10;
// One per cent of a very long novel is hours of reading. It is not finished, which
// is from 99 % on, before no more than this is left.
const LAST_WORDS = 2000;
const NOT_FINISHED = 0.989;

/**
 * How much of a book's text was read, by the length of its chapters. The same
 * words are counted wherever this is shown: it is saved with the place.
 */
export const shareRead = (
	chapters: Chapter[],
	words: number[],
	{
		sectionIndex,
		sectionFraction = 0,
	}: { sectionIndex: number; sectionFraction?: number },
): number => {
	let read = 0;
	let all = 0;
	for (const [i, { orderIndex, isEmpty }] of chapters.entries()) {
		const length = isEmpty ? 0 : ANY_CHAPTER + (words[i] ?? 0);
		all += length;
		if (orderIndex < sectionIndex) {
			read += length;
		} else if (orderIndex === sectionIndex) {
			read += length * clamp01(sectionFraction);
		}
	}
	const share = all > 0 ? clamp01(read / all) : 0;
	return all - read > LAST_WORDS ? Math.min(share, NOT_FINISHED) : share;
};

/**
 * How far a saved place is in its book. Without the length of the chapters, as on
 * a device that never had the book, each of them counts the same.
 */
export const progressOf = (
	place:
		| { sectionIndex: number; sectionFraction?: number; bookFraction?: number }
		| null
		| undefined,
	totalSections: number,
): number => {
	if (!place) {
		return 0;
	}
	const { sectionIndex, sectionFraction = 0, bookFraction } = place;
	return (
		bookFraction ??
		(totalSections > 0
			? Math.min((sectionIndex + clamp01(sectionFraction)) / totalSections, 1)
			: 0)
	);
};
