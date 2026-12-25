import { type BlockPayload, blockToText } from "./blockText";
import { type Chapter, db } from "./db";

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

/** The text of every chapter, some at a time. Stops when onPart says false. */
export const readBook = async (
	bookId: string,
	chapters: Chapter[],
	size: number,
	onPart: (texts: string[][]) => boolean,
) => {
	for (let from = 0; from < chapters.length; from += size) {
		const sections = await db.sections.bulkGet(
			chapters
				.slice(from, from + size)
				.map((chapter): [string, number] => [bookId, chapter.orderIndex]),
		);
		const goOn = onPart(
			sections.map((section) =>
				(section?.blocks ?? []).map((block) =>
					blockToText(block as BlockPayload),
				),
			),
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
	const words: number[] = [];
	await readBook(bookId, contents.chapters, 20, (texts) => {
		words.push(
			...texts.map((blocks) =>
				blocks.reduce((sum, text) => sum + countWords(text), 0),
			),
		);
		return true;
	});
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
