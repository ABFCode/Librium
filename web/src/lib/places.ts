import type { Table } from "dexie";
import type { Doc } from "../../convex/_generated/dataModel";
import { fileOfEdition } from "../../convex/edition";
import type { PlaceMark } from "../../convex/placeMark";
import type { BlockPayload } from "./blockText";
import { chapterAt } from "./chapters";
import type {
	LibriumDatabase,
	LocalBook,
	LocalBookmark,
	LocalHighlight,
	LocalProgress,
} from "./db";
import { type Found, findPlaces, type Section, wordsAt } from "./findPlaces";
import { findHighlight } from "./highlights";
import { mergeBookmarks } from "./mergeRows";
import { progressOf } from "./progress";

// On a device, every saved place of a book counts in the text that it has there. What
// comes from elsewhere and counts in another edition is looked up by its words before
// it is kept. When the text itself is replaced, the places go along with it.

type Numbers = {
	sectionIndex: number;
	blockIndex: number;
	mark?: PlaceMark;
};
/** A book whose text is on this device. */
const hasText = (book: LocalBook | undefined): book is LocalBook =>
	Boolean(book?.parserVersion);

/** What is saved with a place, by the text that is on this device. */
export const markOf = (
	section: Section | undefined,
	{
		sectionIndex,
		blockIndex,
		sectionFraction,
		bookFraction,
	}: Numbers & { sectionFraction?: number; bookFraction?: number },
	{ edition, sectionCount }: Pick<LocalBook, "edition" | "sectionCount">,
	chapter = section?.title,
): PlaceMark => ({
	edition,
	...wordsAt(section?.blocks ?? [], blockIndex),
	progress: progressOf(
		{ sectionIndex, sectionFraction, bookFraction },
		sectionCount,
	),
	chapter,
});

/** For many places in one book, one after another. Reads a chapter only once. */
export const makeMarker = (database: LibriumDatabase, bookId: string) => {
	let known: {
		edition?: string;
		readBy: string;
		section: Section | undefined;
		chapterOf: (section: number, block: number) => string | undefined;
	} | null = null;
	/** Null when the book has another text by now than the place counts in. */
	return async (
		place: Parameters<typeof markOf>[1],
		edition: string | undefined,
	): Promise<PlaceMark | null | undefined> => {
		const book = await database.books.get(bookId);
		if (!hasText(book)) {
			return undefined;
		}
		if (book.edition !== edition) {
			return null;
		}
		const { sectionIndex, blockIndex } = place;
		if (
			known?.edition !== edition ||
			known?.readBy !== book.parserVersion ||
			known.section?.orderIndex !== sectionIndex
		) {
			const [section, contents] = await Promise.all([
				database.sections.get([bookId, sectionIndex]),
				database.contents.get(bookId),
			]);
			const chapters = contents?.chapters;
			known = {
				edition,
				readBy: book.parserVersion,
				section,
				chapterOf: (from, block) =>
					chapters?.[chapterAt(chapters, from, block)]?.title,
			};
		}
		return markOf(
			known.section,
			place,
			book,
			known.chapterOf(sectionIndex, blockIndex),
		);
	};
};

/**
 * A saved place and its words, also of one that was saved here without them. Read
 * together, as both change when the book gets another text.
 */
export const withWords = async <Row extends Numbers & { bookId: string }>(
	database: LibriumDatabase,
	table: Table<Row, string>,
	key: string,
) =>
	database.transaction(
		"r",
		[table, database.books, database.sections, database.contents],
		async () => {
			const row = await table.get(key);
			if (!row || row.mark) {
				return { row, mark: row?.mark };
			}
			const book = await database.books.get(row.bookId);
			const mark = await makeMarker(database, row.bookId)(row, book?.edition);
			return { row, mark: mark ?? undefined };
		},
	);

/**
 * Keeps what was looked up in the text on this device, as long as that is still the
 * same text. Otherwise it is looked up again: a place in the numbers of another text
 * would lead anywhere.
 */
export const keepHere = async <Result>(
	database: LibriumDatabase,
	bookId: string,
	table: Table,
	look: () => Promise<Result>,
	keep: (result: Result) => Promise<unknown>,
) => {
	for (let isKept = false; !isKept; ) {
		const before = await database.books.get(bookId);
		const result = await look();
		isKept = await database.transaction(
			"rw",
			database.books,
			table,
			async () => {
				const now = await database.books.get(bookId);
				if (
					hasText(now) !== hasText(before) ||
					now?.edition !== before?.edition
				) {
					return false;
				}
				await keep(result);
				return true;
			},
		);
	}
};

/**
 * Whether the server's place replaces a saved one. The same version can say more there:
 * one that was saved here without its words may count in any text.
 */
export const isNewerPlace = (from: LocalProgress, here: LocalProgress) =>
	from.syncedServerTime > here.syncedServerTime ||
	(from.syncedServerTime === here.syncedServerTime &&
		!here.dirty &&
		!here.mark &&
		Boolean(from.mark));

/** The server's reading place, in the numbers that it has there. */
export const placeFrom = (
	bookId: string,
	from: Partial<Doc<"userBooks">>,
): LocalProgress | null => {
	// Import creates a shelf entry at section zero before anybody reads.
	// If it arrives during the first scroll it must not move the reader
	// back to the top while that scroll is being saved locally.
	const version =
		from.progressUpdatedAt ??
		(from.progressEditedAt !== undefined ? from.updatedAt : undefined);
	return version === undefined
		? null
		: {
				bookId,
				sectionIndex: from.lastSectionIndex ?? 0,
				blockIndex: from.lastBlockIndex ?? 0,
				blockOffset: from.lastBlockOffset ?? 0,
				sectionFraction: from.lastSectionFraction ?? 0,
				bookFraction: from.lastBookFraction,
				mark: from.mark,
				editedAt: version,
				dirty: 0,
				syncedServerTime: version,
			};
};

const sectionsOf = (database: LibriumDatabase, bookId: string) =>
	database.sections.where("bookId").equals(bookId).sortBy("orderIndex");

/** The same words in this text, as numbers. */
const moved = <Row extends Numbers>(
	row: Row,
	found: Found | null,
	edition: string | undefined,
): Row => ({
	...row,
	...(found && {
		sectionIndex: found.sectionIndex,
		blockIndex: found.blockIndex,
	}),
	...(row.mark && {
		mark: { ...row.mark, edition, progress: found?.progress ?? 0 },
	}),
});
/** By its words, or if nobody knows them, as far into the book as it was. */
const markFor = (row: Numbers, sectionCount: number): PlaceMark =>
	row.mark ?? {
		text: "",
		before: "",
		after: "",
		progress: progressOf(row, sectionCount),
	};

export const placeIn = (
	sections: Section[],
	row: LocalProgress,
	found: Found | null,
	edition: string | undefined,
): LocalProgress => {
	const next = moved(row, found, edition);
	const count =
		sections.find(({ orderIndex }) => orderIndex === next.sectionIndex)?.blocks
			?.length ?? 0;
	const blockOffset = found?.isExact ? row.blockOffset : 0;
	return {
		...next,
		blockOffset,
		sectionFraction:
			count > 0 ? Math.min((next.blockIndex + blockOffset) / count, 1) : 0,
		// To be counted again. See addShares.
		bookFraction: undefined,
	};
};

const bookmarkIn = (
	row: LocalBookmark,
	found: Found | null,
	edition: string | undefined,
): LocalBookmark => ({
	...moved(row, found, edition),
	offset: found?.isExact ? row.offset : 0,
	isNear: found?.isExact ? undefined : true,
});

type Marked = Pick<
	LocalHighlight,
	| "sectionIndex"
	| "fromBlock"
	| "fromOffset"
	| "toBlock"
	| "toOffset"
	| "text"
	| "before"
	| "after"
	| "edition"
	| "progress"
	| "chapter"
>;
const markOfHighlight = (row: Marked, count: number): PlaceMark => {
	const [line = ""] = row.text.split("\n").filter((text) => text.trim());
	const text = line.slice(0, 200);
	return {
		edition: row.edition,
		text,
		before: row.before ?? "",
		after: line.slice(200, 260) || (row.text === line ? (row.after ?? "") : ""),
		progress: row.progress ?? progressOf(row, count),
		chapter: row.chapter,
	};
};
const highlightIn = <Row extends Marked>(
	sections: Section[],
	row: Row,
	found: Found | null,
	edition: string | undefined,
): Row => {
	if (!found) {
		return { ...row, edition };
	}
	const near = {
		...row,
		edition,
		progress: found.progress,
		sectionIndex: found.sectionIndex,
		fromBlock: found.blockIndex,
		toBlock: found.blockIndex + row.toBlock - row.fromBlock,
	};
	const section = sections.find(
		({ orderIndex }) => orderIndex === found.sectionIndex,
	);
	return {
		...near,
		...findHighlight((section?.blocks ?? []) as BlockPayload[], near),
	};
};

/** What someone has saved in a book. */
export type Places = {
	progress?: LocalProgress;
	bookmarks: LocalBookmark[];
	highlights: LocalHighlight[];
};

/** All of them in another text. And which could not be found in it. */
export const movePlaces = (
	sections: Section[],
	edition: string | undefined,
	{ progress, bookmarks, highlights }: Places,
	sectionCount: number,
) => {
	const marks = [
		...(progress ? [progress] : []),
		...bookmarks,
		...highlights,
	].map((row) =>
		"fromBlock" in row
			? markOfHighlight(row, sectionCount)
			: markFor(row, sectionCount),
	);
	const found = findPlaces(sections, marks);
	const [own, ofBookmarks, ofHighlights] = [
		progress ? found[0] : null,
		found.slice(progress ? 1 : 0),
		found.slice((progress ? 1 : 0) + bookmarks.length),
	];
	return {
		progress: progress && placeIn(sections, progress, own, edition),
		isProgressExact: own?.isExact ?? false,
		bookmarks: bookmarks.map((row, i) =>
			bookmarkIn(row, ofBookmarks[i], edition),
		),
		highlights: highlights.map((row, i) =>
			highlightIn(sections, row, ofHighlights[i], edition),
		),
		lostBookmarks: bookmarks.filter((_, i) => !ofBookmarks[i]?.isExact),
		lostHighlights: highlights.filter((_, i) => !ofHighlights[i]?.isExact),
	};
};

/**
 * All of them, each with its words. From the text that they count in until now, or if
 * that isn't sure, without.
 */
export const describedPlaces = async (
	database: LibriumDatabase,
	bookId: string,
	isSure: (row: LocalProgress | LocalBookmark) => boolean = () => true,
): Promise<Places> => {
	const [book, progress, bookmarks, highlights] = await Promise.all([
		database.books.get(bookId),
		database.progress.get(bookId),
		database.bookmarks.where("bookId").equals(bookId).toArray(),
		database.highlights.where("bookId").equals(bookId).toArray(),
	]);
	const places: Places = {
		progress,
		bookmarks: bookmarks.filter((row) => !row.deletedAt),
		highlights: highlights.filter((row) => !row.deletedAt),
	};
	if (!hasText(book)) {
		return places;
	}
	const bare = [...(progress ? [progress] : []), ...places.bookmarks].filter(
		(row) => !row.mark && isSure(row),
	);
	const ids = [...new Set(bare.map((row) => row.sectionIndex))];
	const sections = new Map(
		(
			await database.sections.bulkGet(
				ids.map((id): [string, number] => [bookId, id]),
			)
		).map((section) => [section?.orderIndex, section]),
	);
	const described = <Row extends LocalProgress | LocalBookmark>(
		row: Row,
	): Row =>
		row.mark || !isSure(row)
			? row
			: { ...row, mark: markOf(sections.get(row.sectionIndex), row, book) };
	return {
		...places,
		progress: progress && described(progress),
		bookmarks: places.bookmarks.map(described),
	};
};

/** What the server knows of the places in a book. */
export type KnownPlaces = {
	current: Partial<Doc<"userBooks">> | null;
	bookmarks: Parameters<typeof mergeBookmarks>[1];
};
/** The server's words and numbers for places that came from it without words. */
const takeWords = async (
	database: LibriumDatabase,
	bookId: string,
	{ current, bookmarks }: KnownPlaces,
) => {
	const here = await database.progress.get(bookId);
	const there = current && placeFrom(bookId, current);
	if (
		here &&
		!here.mark &&
		!here.dirty &&
		there?.mark &&
		isNewerPlace(there, here)
	) {
		await database.progress.put(there);
	}
	const rows = await database.bookmarks
		.where("bookId")
		.equals(bookId)
		.toArray();
	const bare = new Set(rows.flatMap((row) => (row.mark ? [] : [row.convexId])));
	await mergeBookmarks(
		database,
		bookmarks.filter((row) => row.mark && bare.has(row._id)),
		rows,
		bookId,
	);
};

/**
 * Before a new text takes the place of the old one: everything that was saved in the
 * book, as it is in the new one. In the same transaction, so that there is no moment
 * at which the two don't belong together.
 */
export const carryPlaces = async (
	database: LibriumDatabase,
	bookId: string,
	next: { sections: Section[]; edition?: string },
	server?: KnownPlaces,
) => {
	const book = await database.books.get(bookId);
	// A place from another device, kept by a Librium from before places had words, can
	// count in the newer file already, although the old text is here. The server may
	// have its words. Otherwise it stays without, and the server's replaces it once it
	// has any. What was read here counts in this text.
	const isNewFile =
		fileOfEdition(book?.edition) !== fileOfEdition(next.edition);
	if (isNewFile && server) {
		await takeWords(database, bookId, server);
	}
	const places = await describedPlaces(
		database,
		bookId,
		(row) =>
			!isNewFile || ("clientKey" in row ? !row.convexId : row.dirty === 1),
	);
	// What the server had can count in this one already.
	const editionOfRow = (row: { mark?: PlaceMark; edition?: string }) =>
		row.mark ? row.mark.edition : hasText(book) ? book.edition : row.edition;
	const isOther = (row: { mark?: PlaceMark; edition?: string }) =>
		editionOfRow(row) !== next.edition;
	const others: Places = {
		progress:
			places.progress && isOther(places.progress) ? places.progress : undefined,
		bookmarks: places.bookmarks.filter(isOther),
		highlights: places.highlights.filter(isOther),
	};
	if (
		!others.progress &&
		others.bookmarks.length + others.highlights.length === 0
	) {
		return;
	}
	const there = movePlaces(
		next.sections,
		next.edition,
		others,
		book?.sectionCount ?? next.sections.length,
	);
	if (there.progress) {
		await database.progress.put(there.progress);
	}
	await database.bookmarks.bulkPut(there.bookmarks);
	await database.highlights.bulkPut(there.highlights);
	// They show the old text.
	await database.bookPictures.where("bookId").equals(bookId).delete();
};

/** The text to look places up in, if they count in another one than this device has. */
const textFor = async (
	database: LibriumDatabase,
	bookId: string,
	editions: (string | undefined)[],
) => {
	const book = await database.books.get(bookId);
	return hasText(book) && editions.some((edition) => edition !== book.edition)
		? { book, sections: await sectionsOf(database, bookId) }
		: null;
};

/**
 * Gives words to what was saved on this device before places had any. Only for a text
 * that is of the file the book has: then all of it counts in that.
 */
export const describeHere = async (
	database: LibriumDatabase,
	bookId: string,
	edition: string | undefined,
) =>
	database.transaction(
		"rw",
		[
			database.books,
			database.sections,
			database.progress,
			database.bookmarks,
			database.highlights,
		],
		async () => {
			const book = await database.books.get(bookId);
			if (!hasText(book) || book.edition !== edition) {
				return;
			}
			const before = await database.progress.get(bookId);
			const bare = new Set(
				await database.bookmarks
					.where("bookId")
					.equals(bookId)
					.filter((row) => !row.mark)
					.primaryKeys(),
			);
			const { progress, bookmarks } = await describedPlaces(database, bookId);
			if (progress && !before?.mark) {
				await database.progress.put(progress);
			}
			await database.bookmarks.bulkPut(
				bookmarks.filter(({ clientKey }) => bare.has(clientKey)),
			);
		},
	);

/** Puts the reading place right, should it count in another text than is here. */
export const settleProgress = (database: LibriumDatabase, bookId: string) =>
	keepHere(
		database,
		bookId,
		database.progress,
		async () => {
			const row = await database.progress.get(bookId);
			return row && { row, next: await progressHere(database, row) };
		},
		async (result) => {
			const live = await database.progress.get(bookId);
			if (
				result &&
				result.next !== result.row &&
				live?.editedAt === result.row.editedAt &&
				live.syncedServerTime === result.row.syncedServerTime
			) {
				await database.progress.put({ ...result.next, dirty: live.dirty });
			}
		},
	);

/** A reading place from elsewhere, as it is in the text on this device. */
export const progressHere = async (
	database: LibriumDatabase,
	row: LocalProgress,
): Promise<LocalProgress> => {
	const { bookId, mark } = row;
	const text = await textFor(database, bookId, [mark?.edition]);
	return text
		? (movePlaces(
				text.sections,
				text.book.edition,
				{ progress: row, bookmarks: [], highlights: [] },
				text.book.sectionCount,
			).progress ?? row)
		: row;
};

/** The same for several places that are only shown. */
export const numbersHere = async <Row extends Numbers>(
	database: LibriumDatabase,
	bookId: string,
	rows: Row[],
): Promise<(Row & { isNear?: true })[]> => {
	const text = await textFor(
		database,
		bookId,
		rows.map(({ mark }) => mark?.edition),
	);
	if (!text) {
		return rows;
	}
	const { edition, sectionCount } = text.book;
	const others = rows.filter((row) => row.mark?.edition !== edition);
	const found = findPlaces(
		text.sections,
		others.map((row) => markFor(row, sectionCount)),
	);
	const there = new Map(
		others.map((row, i) => [
			row,
			{
				...moved(row, found[i], edition),
				...(!found[i]?.isExact && { isNear: true as const }),
			},
		]),
	);
	return rows.map((row) => there.get(row) ?? row);
};

/** And for highlights. */
export const highlightsHere = async <Row extends Marked>(
	database: LibriumDatabase,
	bookId: string,
	rows: Row[],
): Promise<Row[]> => {
	const text = await textFor(
		database,
		bookId,
		rows.map(({ edition }) => edition),
	);
	if (!text) {
		return rows;
	}
	const { edition, sectionCount } = text.book;
	const others = rows.filter((row) => row.edition !== edition);
	const found = findPlaces(
		text.sections,
		others.map((row) => markOfHighlight(row, sectionCount)),
	);
	const there = new Map(
		others.map((row, i) => [
			row,
			highlightIn(text.sections, row, found[i], edition),
		]),
	);
	return rows.map((row) => there.get(row) ?? row);
};
