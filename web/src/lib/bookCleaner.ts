import { db, type LibriumDatabase } from "./db";
import { inUse, makeCleaner } from "./textRules";

/** What the series of these books are called now. */
export const seriesBy = async (
	bookIds: string[],
	database: LibriumDatabase = db,
) => {
	const books = await database.books.bulkGet([...new Set(bookIds)]);
	const names = new Map(
		books.flatMap((book) => (book ? [[book.bookId, book.series]] : [])),
	);
	return (bookId: string) => names.get(bookId)?.trim() || undefined;
};

/** What corrects the text of a book, for what is not in the open reader. */
export const cleanerFor = async (
	bookId: string,
	database: LibriumDatabase = db,
) => {
	const rules = await database.textRules.toArray();
	if (rules.length === 0) {
		return makeCleaner([]);
	}
	const seriesOf = await seriesBy(
		[bookId, ...rules.map((r) => r.bookId)],
		database,
	);
	return makeCleaner(
		inUse(rules, { bookId, series: seriesOf(bookId) }, seriesOf),
	);
};
