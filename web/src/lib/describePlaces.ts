import type { ConvexReactClient } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { LibriumDatabase } from "./db";
import { describeHere, markOf } from "./places";

// What was saved before places had words gets them, while there is a text on this
// device that it counts in. From then on it can be found in any other.

export type Deps = {
	convex: ConvexReactClient;
	database: LibriumDatabase;
	bookId: string;
};
export type ServerPlaces = {
	current: FunctionReturnType<typeof api.userBooks.getUserBook>;
	history: FunctionReturnType<
		typeof api.userBooks.listProgressHistory
	>["history"];
	bookmarks: FunctionReturnType<typeof api.bookmarks.listByUserBook>;
};

const AT_ONCE = 400;

/** The words for what is on the server without them, by the text that it is from. */
export const describeOnServer = async (
	{ convex, database, bookId }: Deps,
	{ current, history, bookmarks }: ServerPlaces,
) => {
	const [book, text] = await database.transaction(
		"r",
		database.books,
		database.sections,
		() =>
			Promise.all([
				database.books.get(bookId),
				database.sections.where("bookId").equals(bookId).toArray(),
			]),
	);
	// Without an edition they count in the first file. Only its text has their words.
	if (!book?.parserVersion || book.edition !== undefined) {
		return;
	}
	const sections = new Map(
		text.map((section) => [section.orderIndex, section]),
	);
	const markAt = (place: {
		sectionIndex: number;
		blockIndex?: number;
		sectionFraction?: number;
	}) =>
		markOf(
			sections.get(place.sectionIndex),
			{ ...place, blockIndex: place.blockIndex ?? 0 },
			book,
		);
	const rows = [
		...history
			.filter((row) => !row.mark)
			.map((row) => ({ kind: "history" as const, row })),
		...bookmarks
			.filter((row) => !row.mark && !row.deletedAt)
			.map((row) => ({ kind: "bookmarks" as const, row })),
	];
	const version = current?.progressUpdatedAt;
	const isBare = Boolean(current && !current.mark && version);
	for (let i = 0; i < Math.max(rows.length, isBare ? 1 : 0); i += AT_ONCE) {
		const some = rows.slice(i, i + AT_ONCE);
		await convex.mutation(api.userBooks.describePlaces, {
			bookId: bookId as never,
			current:
				i === 0 && current && !current.mark && version
					? {
							serverTime: version,
							mark: markAt({
								sectionIndex: current.lastSectionIndex,
								blockIndex: current.lastBlockIndex,
								sectionFraction: current.lastSectionFraction,
							}),
						}
					: undefined,
			history: some.flatMap(({ kind, row }) =>
				kind === "history" ? [{ id: row._id, mark: markAt(row) }] : [],
			),
			bookmarks: some.flatMap(({ kind, row }) =>
				kind === "bookmarks" ? [{ id: row._id, mark: markAt(row) }] : [],
			),
		});
	}
};

export const placesOnServer = async (
	convex: ConvexReactClient,
	bookId: string,
): Promise<ServerPlaces> => {
	const id = { bookId: bookId as never };
	const [current, { history }, bookmarks] = await Promise.all([
		convex.query(api.userBooks.getUserBook, { ...id, knowsEditions: true }),
		convex.query(api.userBooks.listProgressHistory, {
			...id,
			knowsEditions: true,
		}),
		convex.query(api.bookmarks.listByUserBook, {
			...id,
			knowsEditions: true,
		}),
	]);
	return { current, history, bookmarks };
};

/** Once for each book on a device, which has the file that the server has. */
export const describeAll = async (deps: Deps, edition: string | undefined) => {
	const { convex, database, bookId } = deps;
	await describeHere(database, bookId, edition);
	await describeOnServer(deps, await placesOnServer(convex, bookId));
	await database.books.update(bookId, { isDescribed: true });
};
