import { api } from "../../convex/_generated/api";
import { convexClient } from "../convexClient";
import type { BlockPayload } from "./blockText";
import { type Chapter, chapterAt } from "./chapters";
import {
	chaptersOf,
	db,
	getLocalBlocks,
	keepChapters,
	type LocalBook,
	type LocalProgress,
	type LocalTextRule,
} from "./db";

/** Everything for the first look at a book, so that it opens in one go. */
export type ReaderStart = {
	bookId: string;
	book: LocalBook | undefined;
	chapters: Chapter[];
	progress: LocalProgress | null;
	rules: LocalTextRule[];
	// Which of the chapters, and the place in it.
	index: number;
	place: Pick<LocalProgress, "blockIndex" | "sectionFraction">;
	blocks: BlockPayload[];
};

// How long a click waits for the server to say whether another device is further.
const PATIENCE_MS = 150;
const KEEP_MS = 15_000;

/** The place the server knows, asked early so that the reader has it at once. */
const askServer = async (bookId: string) => {
	if (!convexClient.connectionState().isWebSocketConnected) {
		return undefined;
	}
	const id = { bookId: bookId as never };
	const place = convexClient.watchQuery(api.userBooks.getUserBook, id);
	const book = convexClient.watchQuery(api.books.getBook, id);
	const stops = [book.onUpdate(() => {})];
	const answer = new Promise<void>((resolve) => {
		stops.push(place.onUpdate(() => resolve()));
		if (place.localQueryResult() !== undefined) {
			resolve();
		}
		setTimeout(resolve, PATIENCE_MS);
	});
	setTimeout(() => {
		for (const stop of stops) {
			stop();
		}
	}, KEEP_MS);
	await answer;
	return place.localQueryResult();
};

/** null when this device doesn't have the book. */
export const readerStart = async (
	bookId: string,
): Promise<ReaderStart | null> => {
	try {
		const [book, chapters, progress, rules, remote] = await Promise.all([
			db.books.get(bookId),
			chaptersOf(bookId),
			db.progress.get(bookId),
			db.textRules.toArray(),
			askServer(bookId),
		]);
		if (chapters.length === 0) {
			return null;
		}
		void keepChapters(bookId, chapters).catch(() => {});
		// The same choice as in useProgressSync.
		const version =
			remote?.progressUpdatedAt ??
			(remote?.progressEditedAt !== undefined ? remote.updatedAt : 0);
		const isRemoteNewer =
			remote &&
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
