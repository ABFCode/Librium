/** Where someone stopped: a chapter, a paragraph in it, a part of that. */
export type Place = {
	sectionIndex: number;
	blockIndex: number;
	fraction: number;
};

/** Above 0 when a comes after b, below when it comes before. */
export const comparePlaces = (a: Place, b: Place) =>
	a.sectionIndex - b.sectionIndex ||
	a.blockIndex - b.blockIndex ||
	a.fraction - b.fraction;
