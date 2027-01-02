import { type Infer, v } from "convex/values";

// What is saved with a place besides its numbers: what they count in, and the words
// there, in the form of a spine bookmark. By them it is found again in another
// edition. See edition.ts, and src/lib/findPlaces.ts.

export const placeMark = v.object({
	// See edition.ts.
	edition: v.optional(v.string()),
	text: v.string(),
	before: v.string(),
	after: v.string(),
	// How far into the book, from 0 to 1.
	progress: v.number(),
	// The name of its chapter.
	chapter: v.optional(v.string()),
});
export type PlaceMark = Infer<typeof placeMark>;

const LONGEST = 200;
const EDITION = /^[a-f0-9]{0,16}(:\d{1,4})?$/;

export const cleanEdition = (edition: string | undefined) => {
	if (edition !== undefined && !EDITION.test(edition)) {
		throw new Error("Invalid edition.");
	}
	return edition || undefined;
};
const shareOf = (progress: number) =>
	Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;

/** Nobody can keep a book in it, and it can't say what isn't an edition. */
export const cleanMark = (mark: PlaceMark | undefined): PlaceMark | undefined =>
	mark && {
		edition: cleanEdition(mark.edition),
		text: mark.text.slice(0, LONGEST),
		before: mark.before.slice(-LONGEST),
		after: mark.after.slice(0, LONGEST),
		progress: shareOf(mark.progress),
		chapter: mark.chapter?.slice(0, LONGEST),
	};
