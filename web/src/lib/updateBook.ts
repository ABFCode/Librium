import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { editionOf, fileOfBook } from "../../convex/edition";
import { addShares, countChapters } from "./bookText";
import { asChapters, chapterAt } from "./chapters";
import { sha256Hex } from "./contentHash";
import { convertTextOffThread, isTextImport } from "./convertTextOffThread";
import {
	contentsOf,
	type LocalBookmark,
	type LocalHighlight,
	type LocalProgress,
	saveImportedBook,
} from "./db";
import {
	type Deps,
	describeOnServer,
	placesOnServer,
	type ServerPlaces,
} from "./describePlaces";
import { findPlaces, type Section, wordsAt } from "./findPlaces";
import { isBookFile } from "./importQueue";
import { payloadToLocalBookInput } from "./localBook";
import { parseEpubOffThread } from "./parseEpubOffThread";
import { describedPlaces, describeHere, markOf, movePlaces } from "./places";
import { quotaErrorMessage } from "./quotaErrors";
import { bookIdentityPatch, seedBookFromR2 } from "./seedBook";
import { upload } from "./transfer";

// A newer file for a book that is here already, such as a web novel with more
// chapters. First everything is looked at and nothing is changed. What someone saved
// in the book is found again in the newer text by its words.

type Input = ReturnType<typeof payloadToLocalBookInput>;
export type BookUpdate = {
	fileName: string;
	blob: Blob;
	contentHash: string;
	// The file that it was compared with.
	replaces?: string;
	input: Input;
	server: ServerPlaces;
	chapters: { before: number; after: number };
	// Hardly anything of the book is in that file.
	isOtherBook: boolean;
	// Where its reader will be. Nothing for a book that nobody has begun.
	place?: { chapter: string; isExact: boolean };
	// What the words of these are, that are not in the newer file.
	lost: { bookmarks: string[]; highlights: string[] };
};

const SAMPLES = 40;
export const SAME_BOOK = 0.4;

/** How much of a text is in another one, by a few paragraphs from all over it. */
export const shareIn = (from: Section[], to: Section[]) => {
	const all = from.flatMap((section) =>
		(section.blocks ?? []).map((_, block) => ({ section, block })),
	);
	const step = Math.max(1, Math.floor(all.length / SAMPLES));
	const marks = all
		.filter((_, i) => i % step === step >> 1)
		.map(({ section, block }, i, some) => ({
			...wordsAt(section.blocks ?? [], block),
			progress: i / some.length,
		}))
		.filter(({ text }) => text.length >= 20);
	const found = findPlaces(to, marks).filter((place) => place?.isExact);
	return marks.length === 0 ? 1 : found.length / marks.length;
};

const readFile = async (file: File) => {
	if (!isBookFile(file)) {
		throw new Error("Only EPUB, .txt, and .md files are supported.");
	}
	let bytes = new Uint8Array(await file.arrayBuffer());
	if (isTextImport(file.name)) {
		bytes = await convertTextOffThread(bytes, file.name);
	}
	return {
		contentHash: await sha256Hex(bytes),
		blob: new Blob([bytes], { type: "application/epub+zip" }),
		bytes,
	};
};

/** Reads the newer file, and what it would mean for the book. Changes nothing. */
export const prepareUpdate = async (
	{ convex, database, bookId }: Deps,
	file: File,
): Promise<BookUpdate> => {
	const id = { bookId: bookId as never };
	const { bytes, blob, contentHash } = await readFile(file);
	const book = await convex.query(api.books.getBook, id);
	if (!book) {
		throw new Error("This book is no longer in your library.");
	}
	if (!book.epubKey) {
		throw new Error("This book isn't backed up yet. Try again in a moment.");
	}
	if (book.contentHash === contentHash) {
		throw new Error("This is the file that the book has already.");
	}
	const payload = await parseEpubOffThread(bytes).catch((err: unknown) => {
		console.warn("Update: unreadable file", err);
		throw new Error("This file is damaged, or isn't an EPUB.");
	});
	// Places are looked up by the words of the text that they were saved in.
	const edition = editionOf(fileOfBook(book));
	const local = await database.books.get(bookId);
	if (!local?.parserVersion || local.edition !== edition) {
		await seedBookFromR2(convex, bookId, { database, saved: book });
	}
	const [places, old, contents, server, highlights] = await Promise.all([
		describedPlaces(database, bookId),
		database.sections.where("bookId").equals(bookId).sortBy("orderIndex"),
		contentsOf(bookId, database),
		placesOnServer(convex, bookId),
		convex.query(api.highlights.listByBook, { ...id, knowsEditions: true }),
	]);
	const input = payloadToLocalBookInput(
		bookId,
		payload,
		editionOf(
			fileOfBook({
				contentHash,
				originalHash: book.originalHash ?? book.contentHash ?? "unknown",
			}),
		),
	);

	// Those from other devices, too, which this one may not have yet.
	const hereBookmarks = new Set(
		places.bookmarks.flatMap((row) => [row.clientKey, row.convexId]),
	);
	const hereHighlights = new Set(places.highlights.map((row) => row.clientKey));
	const counts = { edition, sectionCount: old.length };
	const sectionAt = (index: number) =>
		old.find(({ orderIndex }) => orderIndex === index);
	const all = {
		progress: places.progress,
		bookmarks: [
			...places.bookmarks,
			...server.bookmarks
				.filter(
					(row) =>
						!row.deletedAt &&
						!hereBookmarks.has(row._id) &&
						!hereBookmarks.has(row.clientKey ?? ""),
				)
				.map((row) => ({
					...(row as unknown as LocalBookmark),
					mark: row.mark ?? markOf(sectionAt(row.sectionIndex), row, counts),
				})),
		],
		highlights: [
			...places.highlights,
			...highlights
				.filter((row) => !row.deletedAt && !hereHighlights.has(row.clientKey))
				.map((row) => row as unknown as LocalHighlight),
		],
	};
	const moved = movePlaces(input.sections, input.edition, all, old.length);
	const next = asChapters(input.sections);
	const at = moved.progress;
	return {
		fileName: file.name,
		blob,
		contentHash,
		replaces: book.contentHash,
		input,
		server,
		chapters: { before: contents.chapters.length, after: next.length },
		isOtherBook: shareIn(old, input.sections) < SAME_BOOK,
		place: at && {
			chapter:
				next[chapterAt(next, at.sectionIndex, at.blockIndex)]?.title ?? "",
			isExact: moved.isProgressExact,
		},
		lost: {
			bookmarks: moved.lostBookmarks.map(
				({ label, mark }) => label?.trim() || mark?.text || "",
			),
			highlights: moved.lostHighlights.map(({ text }) => text),
		},
	};
};

/** The reading place on the server, in the numbers of the newer file. */
const restate = async ({ convex, database, bookId }: Deps) => {
	await countChapters(bookId);
	await addShares(bookId);
	const place: LocalProgress | undefined = await database.progress.get(bookId);
	if (!place?.mark || place.dirty || !place.syncedServerTime) {
		return;
	}
	await convex.mutation(api.userBooks.restatePlace, {
		bookId: bookId as never,
		lastSectionIndex: place.sectionIndex,
		lastBlockIndex: place.blockIndex,
		lastBlockOffset: place.blockOffset,
		lastSectionFraction: place.sectionFraction ?? 0,
		lastBookFraction: place.bookFraction,
		mark: place.mark,
		serverTime: place.syncedServerTime,
	});
};

/** What went wrong, for the one who reads the book. */
export const updateErrorMessage = (err: unknown, size?: number): string => {
	const refused =
		err instanceof ConvexError
			? (err.data as { code?: string; message?: string } | undefined)
			: undefined;
	return (
		(refused?.code === "update_refused" ? refused.message : undefined) ??
		quotaErrorMessage(err, size) ??
		// Not what the server says to programmers.
		(err instanceof Error &&
		!(err instanceof ConvexError) &&
		!err.message.startsWith("[CONVEX")
			? err.message
			: "The book couldn't be updated. Try again in a moment.")
	);
};

const replaceFile = async (
	{ convex, bookId }: Deps,
	{ contentHash, blob, input, replaces, fileName }: BookUpdate,
) => {
	const id = { bookId: bookId as never };
	const { url } = await convex.mutation(api.bookUpdates.startUpdate, {
		...id,
		contentHash,
		fileSize: blob.size,
	});
	await upload(url, blob);
	await convex.action(api.bookUpdates.finishUpdate, {
		...id,
		contentHash,
		replaces,
		sectionCount: input.sections.length,
		fileName,
	});
};

/** From now on the book is that file, on every device. */
export const applyUpdate = async (deps: Deps, update: BookUpdate) => {
	const { convex, database, bookId } = deps;
	const id = { bookId: bookId as never };
	const { contentHash, input } = update;
	const now = await convex.query(api.books.getBook, id);
	// Otherwise it is done, and only the answer got lost.
	if (now?.contentHash !== contentHash) {
		await describeHere(database, bookId, editionOf(fileOfBook(now ?? {})));
		await describeOnServer(deps, update.server);
		await replaceFile(deps, update);
	}
	// Until now an older Librium could save places without words. From here on it can't,
	// and the text that they count in is still on this device.
	await placesOnServer(convex, bookId)
		.then((server) => describeOnServer(deps, server))
		.catch((err) => console.warn("Places without their words", err));
	// It is done. If this device can't keep up now, it fetches the file as others do.
	try {
		const existing = await database.books.get(bookId);
		await saveImportedBook(
			input,
			database,
			existing && {
				...bookIdentityPatch(existing),
				addedAt: existing.addedAt,
			},
		);
		await restate(deps);
	} catch (err) {
		console.warn("Updated, but not yet on this device", err);
	}
};
