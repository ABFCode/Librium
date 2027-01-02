// The text of a book on the simulated devices. Each newer file has more chapters in
// front, so that the same words have another number in every file.

const CHAPTERS = 300;
const MORE = 3;

export const hashOf = (file: number) => file.toString(16).repeat(64);
export const fileOf = (hash: string | undefined) =>
	Number.parseInt(hash?.[0] ?? "0", 16);
/** What a place counts in says which file it is of. None: the first. */
export const indexIn = (edition: string | undefined, chapter: number) =>
	chapter + MORE * fileOf(edition);
export const chapterAt = (edition: string | undefined, index: number) =>
	index - MORE * fileOf(edition);

const DAYS = ["Monday", "Tuesday", "Friday", "Saturday", "Sunday"];
export const wordsOf = (chapter: number, block: number) =>
	`Chapter ${chapter} says ${block}: on ${DAYS[(chapter * 3 + block + 99) % 5]} the ${chapter * 17 + block} bells rang.`;

export const countOf = (file: number) => CHAPTERS + MORE * file;
export const sectionsOf = (file: number) =>
	Array.from({ length: countOf(file) }, (_, orderIndex) => {
		const chapter = orderIndex - MORE * file;
		return {
			orderIndex,
			title: `Chapter ${chapter}`,
			depth: 0,
			blocks: [0, 1, 2, 3].map((block) => ({
				kind: "paragraph",
				inlines: [{ kind: "text", text: wordsOf(chapter, block) }],
			})),
		};
	});
