import { type BlockPayload, blockToText } from "./blockText";
import type { Chapter } from "./chapters";
import { db } from "./db";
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
	for (let from = 0; from < all.length; from += size) {
		const sections = await db.sections.bulkGet(
			all
				.slice(from, from + size)
				.map((orderIndex): [string, number] => [bookId, orderIndex]),
		);
		const goOn = onPart(
			sections.map((section) => {
				const blocks = (section?.blocks ?? []) as BlockPayload[];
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
	const contents = await db.contents.get(bookId);
	if (!contents || contents.words) {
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
	await db.contents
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
	const rows = await (bookId
		? db.progress.where("bookId").equals(bookId)
		: db.progress
	)
		.filter((row) => row.bookFraction === undefined)
		.toArray();
	for (const place of rows) {
		await countChapters(place.bookId);
		const contents = await db.contents.get(place.bookId);
		if (!contents?.words) {
			continue;
		}
		const share = shareRead(contents.chapters, contents.words, place);
		await db.progress
			.where("bookId")
			.equals(place.bookId)
			.modify((row) => {
				// Not if someone read on in the meantime.
				if (row.editedAt === place.editedAt) {
					row.bookFraction ??= share;
				}
			});
	}
};
