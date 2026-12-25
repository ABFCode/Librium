// The book someone picked at the top of the library. It is still open when they
// come back from another page, until they read something.
let picked: string | null = null;

export const pickedBook = () => picked;
export const pickBook = (bookId: string | null) => {
	picked = bookId;
};

// Names of chapters seen since the page opened.
const chapterNames = new Map<string, string>();
export const nameChapter = (
	bookId: string,
	sectionIndex: number,
	title: string,
) => {
	chapterNames.set(`${bookId}/${sectionIndex}`, title);
};
export const chapterName = (bookId: string, sectionIndex: number) =>
	chapterNames.get(`${bookId}/${sectionIndex}`);
