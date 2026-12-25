// The book someone picked at the top of the library. It is still open when they
// come back from another page, until they read something.
let picked: string | null = null;

export const pickedBook = () => picked;
export const pickBook = (bookId: string | null) => {
	picked = bookId;
};
