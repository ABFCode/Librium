import { detectFormat, isSpineError } from "@abfcode/spine";
import { openKindle } from "@abfcode/spine/kindle";
import { editBook, writeEpub } from "@abfcode/spine/write";
import { INCOMPLETE_BOOK_MESSAGE, NO_READABLE_TEXT_MESSAGE } from "./noText";

const reasonOf = (error: unknown) => {
	if (isSpineError(error, "protected")) {
		return "This Kindle book is copy-protected, so Librium can't open it.";
	}
	if (isSpineError(error, "no_text")) {
		return NO_READABLE_TEXT_MESSAGE;
	}
	return "This file is damaged, or is a kind of Kindle book Librium can't read.";
};

/** From then on it is a book like any other: backed up, read, and exported. */
export const kindleToEpub = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => {
	// Some are only named like a Kindle book.
	if (detectFormat(bytes) === "epub") {
		return new Uint8Array(bytes);
	}
	try {
		const book = openKindle(bytes);
		if (book.isComplete) {
			return writeEpub(editBook(book)).bytes;
		}
	} catch (error) {
		console.warn("[librium] unreadable Kindle file", error);
		throw new Error(reasonOf(error));
	}
	throw new Error(INCOMPLETE_BOOK_MESSAGE);
};
