import { type BlockPayload, blockToText } from "./blockText";
import type { Chapter } from "./chapters";
import { db, type LocalProgress } from "./db";
import { shareRead } from "./progress";
import type { Cleaner } from "./textRules";

// A Chinese or Japanese sign, or a Korean syllable, is read about twice as fast
// as a word.
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
const WORDS_A_MINUTE = 230;

export const countWords = (text: string) => {
	const signs = text.match(CJK)?.length ?? 0;
	const rest = signs > 0 ? text.replace(CJK, " ") : text;
	return Math.round((rest.match(/\S+/g)?.length ?? 0) + signs * 0.46);
};

/** How long that takes to read: "6 min", or "3 h" for a whole book in one chapter. */
export const readingTime = (words: number) => {
	const minutes = Math.max(1, Math.round(words / WORDS_A_MINUTE));
	return minutes < 100 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
};

/**
 * The text of every section, some at a time, as it is shown if there is a cleaner.
 * Stops when onPart says false.
 */
export const readBook = async (
	bookId: string,
	chapters: Chapter[],
	size: number,
	onPart: (texts: string[][]) => boolean,
	cleaner?: Cleaner,
) => {
	const all = [...new Set(chapters.map(({ orderIndex }) => orderIndex))];
	const table = db.sections;
	for (let from = 0; from < all.length; from += size) {
		const ids = all.slice(from, from + size);
		// Most batches are consecutive. Read them in one bounded getAll
		// and preserve slots for sections missing from the device.
		const sections = ids.every((id, i) => id === ids[0] + i)
			? await table
					.where(":id")
					.between([bookId, ids[0]], [bookId, ids[ids.length - 1]], true, true)
					.toArray()
			: await table.bulkGet(ids.map((id): [string, number] => [bookId, id]));
		const byId = new Map(sections.map((row) => [row?.orderIndex, row]));
		const goOn = onPart(
			ids.map((id) => {
				const blocks = (byId.get(id)?.blocks ?? []) as BlockPayload[];
				return (cleaner?.blocks(blocks) ?? blocks).map(blockToText);
			}),
		);
		if (!goOn) {
			return false;
		}
	}
	return true;
};

/** Once for each book, some time after it was opened: how long its chapters are. */
export const countChapters = async (bookId: string) => {
	const database = db;
	const contents = await database.contents.get(bookId);
	if (database !== db || !contents || contents.words) {
		return;
	}
	// By section, and in that by block: a chapter can be a part of one.
	const counts: number[][] = [];
	await readBook(bookId, contents.chapters, 20, (texts) => {
		counts.push(...texts.map((blocks) => blocks.map(countWords)));
		return true;
	});
	const words = contents.chapters.map(({ orderIndex, from, to }) =>
		(counts[orderIndex] ?? [])
			.slice(from, to)
			.reduce((sum, count) => sum + count, 0),
	);
	await database.contents
		.where("bookId")
		.equals(bookId)
		.modify((row) => {
			// Not if the book was read again in the meantime.
			if (row.chapters.length === words.length) {
				row.words = words;
			}
		});
};

/** How much of the text was read, for places saved before that was known. */
export const addShares = async (bookId?: string) => {
	const database = db;
	const rows = bookId
		? await database.progress.where("bookId").equals(bookId).toArray()
		: await database.progress.toArray();
	const pending = rows.filter((row) => row.bookFraction === undefined);
	// A contents row may itself contain thousands of chapters. Keep only
	// a batch in memory, and count unmeasured books one at a time.
	for (let start = 0; start < pending.length; start += 50) {
		const batch = pending.slice(start, start + 50);
		const books = await database.contents.bulkGet(
			batch.map((row) => row.bookId),
		);
		const shares = new Map<string, number>();
		for (const [i, place] of batch.entries()) {
			let contents = books[i];
			if (!contents) continue;
			if (!contents.words) {
				if (database !== db) return;
				await countChapters(place.bookId);
				contents = await database.contents.get(place.bookId);
			}
			if (contents?.words)
				shares.set(
					place.bookId,
					shareRead(contents.chapters, contents.words, place),
				);
		}
		if (!shares.size) continue;
		await database.transaction("rw", database.progress, async () => {
			const live = await database.progress.bulkGet(
				batch.map((row) => row.bookId),
			);
			const updates: LocalProgress[] = [];
			for (const [i, row] of live.entries()) {
				if (
					!row ||
					row.bookFraction !== undefined ||
					row.editedAt !== batch[i].editedAt ||
					// The book got another text, and the place moved with it.
					row.mark?.edition !== batch[i].mark?.edition
				)
					continue;
				const bookFraction = shares.get(row.bookId);
				if (bookFraction !== undefined) updates.push({ ...row, bookFraction });
			}
			if (updates.length) await database.progress.bulkPut(updates);
		});
	}
};
