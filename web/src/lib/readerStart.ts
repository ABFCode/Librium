import { api } from "../../convex/_generated/api";
import { convexClient } from "../convexClient";
import type { BlockPayload } from "./blockText";
import { type Chapter, chapterAt } from "./chapters";
import {
	contentsOf,
	db,
	getLocalBlocks,
	type LocalBook,
	type LocalProgress,
	type LocalTextRule,
} from "./db";

/** Everything for the first look at a book, so that it opens in one go. */
export type ReaderStart = {
	bookId: string;
	book: LocalBook | undefined;
	chapters: Chapter[];
	words?: number[];
	progress: LocalProgress | null;
	rules: LocalTextRule[];
	// Which of the chapters, and the place in it.
	index: number;
	place: Pick<LocalProgress, "blockIndex" | "sectionFraction">;
	blocks: BlockPayload[];
};

// Intent preloads run even for books that are only passed over. Consult
// Convex's cache without subscribing. The mounted reader owns live updates.
const cachedPlace = (bookId: string) => {
	if (!convexClient.connectionState().isWebSocketConnected) return undefined;
	return convexClient
		.watchQuery(api.userBooks.getUserBook, {
			bookId: bookId as never,
			knowsEditions: true,
		})
		.localQueryResult();
};

/** null when this device doesn't have the book. */
export const readerStart = async (
	bookId: string,
): Promise<ReaderStart | null> => {
	try {
		const [book, { chapters, words }, progress, rules] = await Promise.all([
			db.books.get(bookId),
			contentsOf(bookId, db, true),
			db.progress.get(bookId),
			db.textRules.toArray(),
		]);
		if (chapters.length === 0) {
			return null;
		}
		// The same choice as in useProgressSync.
		const remote = cachedPlace(bookId);
		const version =
			remote?.progressUpdatedAt ??
			(remote?.progressEditedAt !== undefined ? remote.updatedAt : 0);
		const isRemoteNewer =
			remote &&
			// Else it has to be looked up first, which the reader does.
			remote.mark?.edition === book?.edition &&
			(!progress || (!progress.dirty && version > progress.syncedServerTime));
		const place = isRemoteNewer
			? {
					sectionIndex: remote.lastSectionIndex,
					blockIndex: remote.lastBlockIndex,
					sectionFraction: remote.lastSectionFraction,
				}
			: progress;
		const { sectionIndex = 0, blockIndex = 0, sectionFraction } = place ?? {};
		const saved = chapterAt(chapters, sectionIndex, blockIndex);
		const index = saved < 0 ? chapterAt(chapters, 0) : saved;
		const blocks = await getLocalBlocks(bookId, chapters[index].orderIndex);
		return {
			bookId,
			book,
			chapters,
			words,
			progress: progress ?? null,
			rules,
			index,
			place: saved < 0 ? { blockIndex: 0 } : { blockIndex, sectionFraction },
			blocks: (blocks ?? []) as BlockPayload[],
		};
	} catch {
		// The reader finds out for itself, only a little later.
		return null;
	}
};
