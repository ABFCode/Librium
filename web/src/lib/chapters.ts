import type { LocalSection } from "./db";

// A book is stored by the entries of its contents list, its sections. Saved places
// count in those. An entry that is far too long for one chapter has several, each
// a range of its blocks. So finding them moves nobody's place.

export type Chapter = Pick<
	LocalSection,
	"title" | "orderIndex" | "front" | "isEmpty" | "sameAs"
> & {
	// The first of its blocks, and the first after them. Only for one of several.
	from?: number;
	to?: number;
};

type Entry = Pick<
	LocalSection,
	"title" | "orderIndex" | "front" | "isEmpty" | "sameAs" | "parts" | "blocks"
>;

const letters = (text: string) =>
	text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** What the list of chapters shows. */
export const asChapters = (entries: Entry[]): Chapter[] => {
	const chapters: Chapter[] = [];
	const firstOf = new Map<number, number>();
	for (const entry of entries) {
		const {
			title,
			orderIndex,
			front,
			isEmpty,
			sameAs,
			parts = [],
			blocks,
		} = entry;
		firstOf.set(orderIndex, chapters.length);
		if (parts.length === 0) {
			chapters.push({ title, orderIndex, front, isEmpty, sameAs });
			continue;
		}
		const [first] = parts;
		if (first.from > 0) {
			chapters.push({
				title,
				orderIndex,
				front: front && Math.min(front, first.from),
				from: 0,
				to: first.from,
			});
		} else if (
			!letters(first.title).startsWith(letters(title)) &&
			!letters(title).startsWith(letters(first.title))
		) {
			// "Part Five" is right above its first chapter, and only a name.
			chapters.push({ title, orderIndex, isEmpty: true, from: 0, to: 0 });
			firstOf.set(orderIndex, chapters.length);
		}
		for (const [i, part] of parts.entries()) {
			chapters.push({
				title: part.title,
				orderIndex,
				from: part.from,
				to: parts[i + 1]?.from ?? blocks?.length,
			});
		}
	}
	return chapters.map((chapter) =>
		chapter.sameAs === undefined
			? chapter
			: { ...chapter, sameAs: firstOf.get(chapter.sameAs) },
	);
};

/** What a chapter is known by while the list may change. */
export const chapterKey = (
	bookId: string,
	{ orderIndex, from, isEmpty }: Chapter,
) =>
	`${bookId}:${orderIndex}${from ? `:${from}` : ""}${isEmpty ? ":name" : ""}`;

/** The nearest one on that side with something in it. */
export const nextChapter = (
	chapters: Chapter[] | undefined,
	index: number,
	by: 1 | -1,
): number | null => {
	for (let i = index + by; chapters?.[i]; i += by) {
		if (!chapters[i].isEmpty) {
			return i;
		}
	}
	return null;
};

/** The chapter to open for an entry of the list, which may be only a name. */
export const openable = (chapters: Chapter[], index: number): number =>
	chapters[index]?.isEmpty
		? (chapters[index].sameAs ??
			nextChapter(chapters, index, 1) ??
			nextChapter(chapters, index, -1) ??
			index)
		: index;

// asChapters emits sections in order, then parts in block order. Take
// the last equal start so a name-only entry yields to its first part.
export const pastChapter = (
	chapters: Chapter[],
	section: number,
	block = Infinity,
) => {
	let lo = 0;
	let hi = chapters.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		const { orderIndex, from = 0 } = chapters[mid];
		if (orderIndex < section || (orderIndex === section && from <= block))
			lo = mid + 1;
		else hi = mid;
	}
	return lo;
};

const rangeAt = (chapters: Chapter[], section: number, block: number) => {
	const index = pastChapter(chapters, section, block) - 1;
	return chapters[index]?.orderIndex === section ? index : -1;
};

/** About which block that share of a section is. 0 when nobody counted them. */
export const blockAtShare = (
	chapters: Chapter[],
	section: number,
	share: number,
) => {
	const last = chapters[rangeAt(chapters, section, Infinity)];
	return Math.floor((last?.to ?? 0) * share);
};

/** The chapter to open for a place. -1 when the book has no such section. */
export const chapterAt = (
	chapters: Chapter[],
	section: number,
	block = 0,
): number => {
	const index = rangeAt(chapters, section, block);
	const open = openable(chapters, index);
	return open === index
		? index
		: rangeAt(chapters, chapters[open].orderIndex, block);
};
