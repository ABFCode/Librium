import { type ReadingStatus, STATUS_OPTIONS } from "./status";

// One shelf is open at a time. Combining filters left people looking at an
// empty page with two of them still on.
export type Shelf = "all" | ReadingStatus | "device" | `collection:${string}`;

export const collectionShelf = (key: string): Shelf => `collection:${key}`;

export const shelfCollection = (shelf: Shelf): string | null =>
	shelf.startsWith("collection:") ? shelf.slice("collection:".length) : null;

export const isShelf = (value: string | null): value is Shelf =>
	value !== null &&
	(value === "all" ||
		value === "device" ||
		value.startsWith("collection:") ||
		STATUS_OPTIONS.some((option) => option.key === value));

export const SORTS = {
	recent: "Last read",
	added: "Recently added",
	title: "Title",
	author: "Author",
	progress: "Progress",
	length: "Length",
	series: "Series",
} as const;

export type LibrarySort = keyof typeof SORTS;
export type LibraryView = "covers" | "list";

/** A steady colour for a book, shown until its cover is there. */
export const bookHue = (title: string): number => {
	let hash = 7;
	for (const character of title) {
		hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 360;
	}
	return hash;
};
