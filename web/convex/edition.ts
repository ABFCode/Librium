// A saved place is a section and a block: numbers, which are only right in the text
// that they were counted in. That is its edition: which file, and how Librium cut it.
//
// Nothing: the file that the book was added with, cut as it always was. So places
// from before there were editions say the right thing.

/**
 * How Librium and spine cut a book into sections and blocks. To be raised when that
 * changes for real books, and only then: all places are looked up again by their
 * words. Raise PARSER_VERSION with it, so that devices read their books again.
 */
export const NUMBERING = 1;

type Hashes = { contentHash?: string; originalHash?: string };

/** The file that a book has now. Nothing when it is still the first one. */
export const fileOfBook = ({ contentHash, originalHash }: Hashes): string =>
	!contentHash || !originalHash || contentHash === originalHash
		? ""
		: contentHash.slice(0, 16);

export const editionOf = (
	file: string,
	numbering = NUMBERING,
): string | undefined =>
	numbering === 1 ? file || undefined : `${file}:${numbering}`;

/** Which file an edition is of. */
export const fileOfEdition = (edition: string | undefined): string =>
	(edition ?? "").split(":")[0];
