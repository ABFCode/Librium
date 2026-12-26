// The book someone picked at the top of the library. It is still open when they
// come back from another page, until they read something.
let picked: string | null = null;

export const pickedBook = () => picked;
export const pickBook = (bookId: string | null) => {
	picked = bookId;
};

// The chapter each book was open at last, so that the library has it at once.
export type ChapterSeen = {
	sectionIndex: number;
	title: string;
	left: number;
	total: number;
};
const seen = new Map<string, ChapterSeen>();
export const sawChapter = (bookId: string, chapter: ChapterSeen) => {
	seen.set(bookId, chapter);
};
export const chapterSeen = (bookId: string, sectionIndex: number) => {
	const chapter = seen.get(bookId);
	return chapter?.sectionIndex === sectionIndex ? chapter : undefined;
};
