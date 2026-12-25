// Whole-book search over text that is kept in memory, original and lower-cased,
// so that a scan is nothing but indexOf.

export type SectionText = {
	texts: string[];
	lower: string[];
};

export type SearchMatch = {
	sectionIndex: number;
	blockIndex: number;
	before: string;
	match: string;
	after: string;
};

export type SearchHits = {
	// Up to where the reader is, the nearest first.
	soFar: SearchMatch[];
	soFarCount: number;
	// What is still to come, and may give something away.
	later: SearchMatch[];
	laterCount: number;
};

type Hit = [sectionIndex: number, blockIndex: number, at: number];

// Chapters between two pauses.
const WINDOW = 200;
const BEFORE = 46;
const AFTER = 64;

/** A few words around the match, cut between words. */
const cut = (text: string, at: number, length: number) => {
	let start = Math.max(0, at - BEFORE);
	if (start > 0) {
		const space = text.indexOf(" ", start);
		// Chinese has none.
		start = space >= 0 && space < at ? space + 1 : start;
	}
	let end = Math.min(text.length, at + length + AFTER);
	if (end < text.length) {
		const space = text.lastIndexOf(" ", end);
		end = space > at + length ? space : end;
	}
	return {
		before: (start > 0 ? "… " : "") + text.slice(start, at),
		match: text.slice(at, at + length),
		after: text.slice(at + length, end) + (end < text.length ? " …" : ""),
	};
};

/**
 * One match for each paragraph. pause is called now and then, so that a huge book
 * never blocks the page. When it answers false the search stops with null.
 */
export async function searchBook(
	book: SectionText[],
	query: string,
	place: { sectionIndex: number; blockIndex: number },
	{
		cap = 60,
		pause = async () => true,
	}: { cap?: number; pause?: () => Promise<boolean> } = {},
): Promise<SearchHits | null> {
	const wanted = query.trim().toLowerCase();
	const soFar: Hit[] = [];
	const later: Hit[] = [];
	let soFarCount = 0;
	let laterCount = 0;
	for (let s = 0; wanted && s < book.length; s++) {
		if (s > 0 && s % WINDOW === 0 && !(await pause())) {
			return null;
		}
		const { lower } = book[s];
		for (let b = 0; b < lower.length; b++) {
			const at = lower[b].indexOf(wanted);
			if (at < 0) {
				continue;
			}
			const isLater =
				s > place.sectionIndex ||
				(s === place.sectionIndex && b > place.blockIndex);
			if (isLater) {
				laterCount++;
				if (later.length < cap) {
					later.push([s, b, at]);
				}
			} else {
				soFarCount++;
				soFar.push([s, b, at]);
				if (soFar.length > cap) {
					soFar.shift();
				}
			}
		}
	}
	const show = ([sectionIndex, blockIndex, at]: Hit): SearchMatch => ({
		sectionIndex,
		blockIndex,
		...cut(book[sectionIndex].texts[blockIndex], at, wanted.length),
	});
	return {
		soFar: soFar.reverse().map(show),
		soFarCount,
		later: later.map(show),
		laterCount,
	};
}
