import type {
	LibriumDatabase,
	LocalBook,
	LocalBookStatus,
	LocalCollectionBook,
} from "./db";
import type { ReadingStatus } from "./status";

type RemoteStatus = {
	bookId: string;
	status: ReadingStatus | null;
	statusUpdatedAt: number;
};

function needsStatus(remote: RemoteStatus, row?: LocalBookStatus) {
	// Keep automatic statuses sparse, but propagate clears of explicit ones.
	return row
		? !row.dirty && remote.statusUpdatedAt > (row.syncedServerTime ?? 0)
		: remote.status !== null;
}

export async function mergeStatuses(
	database: LibriumDatabase,
	remote: RemoteStatus[],
	snapshot: LocalBookStatus[],
) {
	const byId = new Map(snapshot.map((row) => [row.bookId, row]));
	const pending = remote.filter((entry) =>
		needsStatus(entry, byId.get(entry.bookId)),
	);
	if (!pending.length) return;
	// The snapshot only rules out work. Check the latest rows again under
	// the write lock, so an intervening offline edit always wins.
	await database.transaction("rw", database.bookStatus, async () => {
		const live = await database.bookStatus.bulkGet(
			pending.map((entry) => entry.bookId),
		);
		const updates: LocalBookStatus[] = [];
		for (const [i, entry] of pending.entries()) {
			if (needsStatus(entry, live[i]))
				updates.push({
					bookId: entry.bookId,
					status: entry.status,
					editedAt: entry.statusUpdatedAt,
					dirty: 0,
					syncedServerTime: entry.statusUpdatedAt,
				});
		}
		if (updates.length) await database.bookStatus.bulkPut(updates);
	});
}

type RemoteBook = Pick<
	LocalBook,
	| "title"
	| "author"
	| "series"
	| "seriesIndex"
	| "description"
	| "sourceUrl"
	| "language"
> & {
	_id: string;
	updatedAt: number;
	sectionCount?: number;
	coverUpdatedAt?: number;
};

const metadataKeys = [
	"title",
	"author",
	"series",
	"seriesIndex",
	"description",
	"sourceUrl",
] as const;

function staleCover(remote: RemoteBook, local: LocalBook) {
	return (
		local.coverBlob &&
		remote.coverUpdatedAt !== undefined &&
		(local.coverVersion ?? 0) < remote.coverUpdatedAt
	);
}

function needsDetails(book: RemoteBook, row: LocalBook) {
	// Another tab may already have newer metadata, even after our snapshot.
	return (
		book.updatedAt >= (row.detailsVersion ?? 0) &&
		(staleCover(book, row) ||
			(book.language && row.language !== book.language) ||
			metadataKeys.some((key) => (row[key] ?? null) !== (book[key] ?? null)))
	);
}

// Seed a shelf in a single commit. One commit per book used to invalidate
// the whole live query (including every cover) after each individual insert.
export async function mergeShelf(
	database: LibriumDatabase,
	remote: RemoteBook[],
	snapshot: LocalBook[],
) {
	const byId = new Map(snapshot.map((row) => [row.bookId, row]));
	const pending = remote.filter((book) => {
		const row = byId.get(book._id);
		return !row || needsDetails(book, row);
	});
	if (!pending.length) return;
	await database.transaction("rw", database.books, async () => {
		const live = await database.books.bulkGet(pending.map((book) => book._id));
		const updates: LocalBook[] = [];
		for (const [i, book] of pending.entries()) {
			const row = live[i];
			// Don't demote a concurrent download or resurrect a concurrent deletion.
			if (Boolean(row) !== byId.has(book._id)) continue;
			if (row && !needsDetails(book, row)) continue;
			const next: LocalBook = {
				...(row ?? {
					bookId: book._id,
					sectionCount: book.sectionCount ?? 0,
					parserVersion: "",
					addedAt: Date.now(),
				}),
				title: book.title,
				author: book.author,
				series: book.series,
				seriesIndex: book.seriesIndex,
				description: book.description,
				sourceUrl: book.sourceUrl,
				language: book.language || row?.language,
				detailsVersion: book.updatedAt,
			};
			if (row && staleCover(book, row)) {
				delete next.coverBlob;
				delete next.coverType;
				delete next.coverVersion;
			}
			updates.push(next);
		}
		if (updates.length) await database.books.bulkPut(updates);
	});
}

// One live read and commit for the whole selection. A re-add must retain
// the tombstone's client key, server id and version to order it after removal.
export async function addCollectionBooks(
	database: LibriumDatabase,
	collectionKey: string,
	bookIds: string[],
) {
	const table = database.collectionBooks;
	await database.transaction("rw", table, async () => {
		const existing = await table
			.where("collectionKey")
			.equals(collectionKey)
			.toArray();
		const pending = new Set(bookIds);
		const deleted = new Map<string, LocalCollectionBook>();
		for (const row of existing) {
			if (!row.deletedAt) pending.delete(row.bookId);
			else if (!deleted.has(row.bookId)) deleted.set(row.bookId, row);
		}
		const now = Date.now();
		const updates: LocalCollectionBook[] = [];
		for (const bookId of pending) {
			const previous = deleted.get(bookId);
			updates.push(
				previous
					? {
							...previous,
							deletedAt: undefined,
							editedAt: Math.max(
								now,
								(previous.editedAt ?? previous.createdAt) + 1,
							),
							dirty: 1,
						}
					: {
							clientKey: crypto.randomUUID(),
							collectionKey,
							bookId,
							createdAt: now,
							editedAt: now,
							syncedServerTime: 0,
							createSent: 0,
							dirty: 1,
						},
			);
		}
		if (updates.length) await table.bulkPut(updates);
	});
}
