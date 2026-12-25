/** "Chapter 405: The Gate" is a label and a name. Many titles are only one. */
export type ChapterName = { label?: string; name: string };

const NUMBER = String.raw`\d+(?:\.\d+)?`;
const LABELS = [
	new RegExp(
		String.raw`^((?:chapter|chap\.?|ch\.?|episode|ep\.?)\s*${NUMBER})(?:\s*[:.\-–—|]\s*|\s+)(.+)$`,
		"i",
	),
	/^(chapter\s+[ivxlc]+)\s*[:.\-–—|]\s*(.+)$/i,
	// A number in words needs something between, or "Chapter House" had a label.
	/^(chapter\s+[a-z]+(?:-[a-z]+)?)\s*[:–—|]\s*(.+)$/i,
	/^(第\s*[\d〇零一二三四五六七八九十百千两]+\s*[章回话話节])[\s:：]*(.+)$/,
	/^(제?\s*\d+\s*[화장])(?:\s*[:.\-–—]\s*|\s+)(.+)$/,
];

// "Name of the Book - Chapter 367 (367/700)", as files from some sites have it.
const IN_BOOK = [
	new RegExp(
		String.raw`^.+?\s*[-–—]\s*((?:chapter|episode)\s*${NUMBER})\s*(?:\(\d+\/\d+\))?$`,
		"i",
	),
	/^.+?[-–—\s]\s*(\d+화)\s*(?:\(\d+\/\d+\))?$/,
];

const ONLY_LABEL = new RegExp(
	String.raw`^(?:(?:chapter|chap\.?|ch\.?|episode|ep\.?)\s*(?:${NUMBER}|[ivxlc]+|[a-z]+(?:[-\s][a-z]+)?)|\d{1,4}|第\s*[\d〇零一二三四五六七八九十百千两]+\s*[章回话話节]|\d+화)[.:]?$`,
	"i",
);
/** "Chapter 5" or "Chapter Five", and nothing about what happens in it. */
export const isOnlyLabel = (title: string) => ONLY_LABEL.test(title.trim());

export const chapterName = (title: string): ChapterName => {
	const clean = title
		.replace(/\s+/g, " ")
		// Left over from Markdown.
		.replace(/^[\s*]+|[\s*]+$/g, "");
	for (const pattern of IN_BOOK) {
		const name = pattern.exec(clean)?.[1];
		if (name) {
			return { name };
		}
	}
	for (const pattern of LABELS) {
		const [, label, name] = pattern.exec(clean) ?? [];
		// "Chapter 1-211" is a range.
		if (name && !/^[\d\s.\-–—]+$/.test(name)) {
			return { label, name };
		}
	}
	return { name: clean };
};

/** The number a title gives its chapter, which need not be its place in the book. */
export const chapterNumber = (title: string): number | undefined => {
	const found =
		/\b(?:chapter|chap|ch|episode|ep)\b\.?\s*(\d+)/i.exec(title) ??
		/第\s*(\d+)\s*[章回话話节]/.exec(title) ??
		/(\d+)\s*[화장]/.exec(title) ??
		/^\s*(\d+)\b/.exec(title);
	return found ? Number(found[1]) : undefined;
};

/** Whether a list of these has to be numbered to find anything in it. */
export const areNumbered = (titles: string[]) =>
	titles.filter((title) => chapterNumber(title) !== undefined).length >
	titles.length / 2;

/**
 * The chapters someone may mean, as positions in the book. For a number that is
 * the chapter with this number and the ones after it.
 */
export const findChapters = (titles: string[], query: string): number[] => {
	const wanted = query.trim().toLowerCase();
	const all = titles.map((_, index) => index);
	if (!wanted) {
		return all;
	}
	if (/^\d[\d\s,.]*$/.test(wanted)) {
		const number = Number(wanted.replace(/\D/g, ""));
		const named = areNumbered(titles)
			? titles.findIndex((title) => chapterNumber(title) === number)
			: -1;
		const start = named >= 0 ? named : number - 1;
		return start >= 0 && start < titles.length
			? all.slice(start, start + 8)
			: [];
	}
	return all.filter((index) => titles[index].toLowerCase().includes(wanted));
};
