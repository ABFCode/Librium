import { type Book, openBook } from "@abfcode/spine";
import { editBook, writeEpub } from "@abfcode/spine/write";

// Parse-modify-write: rebuild an EPUB with Librium's edited identity baked
// in, so an exported file carries the metadata you fixed (via the editor /
// NovelUpdates clipper) instead of whatever the source shipped with. What is not
// changed stays as it was, byte for byte.

export type ExportMetadata = {
	title?: string;
	author?: string;
	series?: string;
	seriesIndex?: string;
	description?: string;
};

export type ExportCover = {
	bytes: Uint8Array;
	mediaType: string;
};

/** A new description takes the place of the first one only. None takes them all. */
const withOneDescription = (book: Book): Book => {
	const all = book.epub.metadataElements.filter(
		({ name }) => name === "dc:description",
	);
	if (all.length < 2) {
		return book;
	}
	const draft = editBook(book);
	draft.metadata.description = undefined;
	return openBook(writeEpub(draft).bytes);
};

export function rewriteEpubBytes(
	bytes: Uint8Array,
	metadata: ExportMetadata,
	cover?: ExportCover,
): Uint8Array<ArrayBuffer> {
	const draft = editBook(withOneDescription(openBook(bytes)));
	const { metadata: own } = draft;
	// The local book row mirrors the book's full identity (import fills it,
	// edits update it, clears empty it) — so an absent field here means the
	// user CLEARED it, and the override removes the source value rather than
	// letting it survive into the export. Keep this field list in sync with
	// seedBook.ts's bookIdentityPatch (the re-seed side of the same identity).
	if (metadata.title?.trim()) {
		// Title never clears (the editor blocks empty titles).
		own.title = metadata.title.trim();
		own.subtitle = undefined;
	}
	// Librium stores one display string; keep it as a single creator rather
	// than guessing at how to split it.
	const author = metadata.author?.trim();
	own.authors = author ? [{ name: author }] : [];
	own.description = metadata.description?.trim() || undefined;
	const series = metadata.series?.trim();
	const position = metadata.seriesIndex?.trim();
	own.series = series
		? { name: series, ...(position ? { position } : {}) }
		: undefined;
	if (cover && cover.bytes.length > 0) {
		// Also on the cover page inside the book, which spine points at it.
		draft.setCover(cover);
	}
	return writeEpub(draft).bytes;
}
