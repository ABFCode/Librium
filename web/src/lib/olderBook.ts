import type { ConvexReactClient } from "convex/react";
import { api } from "../../convex/_generated/api";
import { asChapters } from "./chapters";
import { contentsOf, type LibriumDatabase } from "./db";
import { SAME_BOOK, shareIn } from "./updateBook";

// A file that is added can be a newer one of a book that is here, as when a web novel
// has gone on. By its name, and if its text is on this device, by that.

export type OlderBook = {
	bookId: string;
	title: string;
	chapters: { before: number; after: number };
};

/** As two files of one book have it: without how far it goes. */
export const nameOf = (title: string) =>
	title
		.normalize("NFKC")
		.toLowerCase()
		.replace(
			/\b(?:chapters?|chaps?|ch|c)\.?\s*\d+\s*(?:[-\u2013\u2014~]|to)\s*(?:c|ch)?\.?\s*\d+/g,
			" ",
		)
		.replace(/\b(?:complete|completed|ongoing|updated)\b/g, " ")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

export const findOlder = async (
	convex: ConvexReactClient,
	database: LibriumDatabase,
	file: {
		title: string;
		author?: string;
		contentHash: string;
		sections: Parameters<typeof asChapters>[0];
	},
): Promise<OlderBook | null> => {
	const name = nameOf(file.title);
	if (!name) {
		return null;
	}
	const writer = nameOf(file.author ?? "");
	const alike = (await database.books.toArray()).filter(
		({ title, author }) =>
			nameOf(title) === name &&
			(!writer || !author || nameOf(author) === writer),
	);
	for (const { bookId, title, parserVersion, sectionCount } of alike) {
		const book = await convex.query(api.books.getBook, {
			bookId: bookId as never,
		});
		if (book?.contentHash === file.contentHash) {
			// The same file again. The import knows what to do.
			return null;
		}
		if (!book?.epubKey) {
			continue;
		}
		const old = parserVersion
			? await database.sections.where("bookId").equals(bookId).toArray()
			: [];
		if (old.length > 0 && shareIn(old, file.sections) < SAME_BOOK) {
			// Another one of that name.
			continue;
		}
		const { chapters } = await contentsOf(bookId, database);
		return {
			bookId,
			title,
			chapters: {
				before: chapters.length || sectionCount,
				after: asChapters(file.sections).length,
			},
		};
	}
	return null;
};
