import type { Table } from "dexie";
import type {
	LibriumDatabase,
	LocalBookmark,
	LocalCollection,
	LocalCollectionBook,
	SyncedRow,
} from "./db";

// A snapshot can rule out work, but another tab may have written since.
// Recheck every candidate under one write lock and notify observers once.
type Changes<Row> = Map<string, (live: Row | undefined) => Row | undefined>;

async function commit<Row extends { clientKey: string }>(
	table: Table<Row, string>,
	changes: Changes<Row>,
) {
	if (!changes.size) return;
	await table.db.transaction("rw", table, async () => {
		// A new device often receives the whole table at once. In that
		// case one getAll also avoids hundreds of individual key misses.
		const rows =
			changes.size >= 50 && (await table.count()) <= changes.size
				? await table.toArray()
				: await table.bulkGet([...changes.keys()]);
		const live = new Map<string, Row>();
		for (const row of rows) if (row) live.set(row.clientKey, row);
		const updates: Row[] = [];
		for (const [key, change] of changes) {
			const next = change(live.get(key));
			if (next) updates.push(next);
		}
		if (updates.length) await table.bulkPut(updates);
	});
}

type Remote = {
	clientKey: string;
	createdAt?: number;
	updatedAt: number;
	deletedAt?: number;
};

/** Highlights and text corrections are replaced as a whole. */
export function mergeRows<Row extends SyncedRow, From extends Remote>(
	table: Table<Row, string>,
	remote: From[],
	local: Row[],
	// here: what is kept of it on this device until now.
	take: (from: From, here: Row | undefined) => Omit<Row, keyof SyncedRow>,
) {
	const known = new Map(local.map((row) => [row.clientKey, row]));
	const isNews = (from: From, row: SyncedRow | undefined) =>
		row
			? from.updatedAt > row.syncedServerTime &&
				(!row.dirty || Boolean(from.deletedAt))
			: !from.deletedAt;
	const changes: Changes<Row> = new Map();
	for (const from of remote) {
		const { clientKey, updatedAt, deletedAt } = from;
		if (!isNews(from, known.get(clientKey))) continue;
		changes.set(clientKey, (live) => {
			if (!isNews(from, live)) return;
			return {
				...take(from, live),
				clientKey,
				createdAt: from.createdAt ?? 0,
				deletedAt,
				editedAt: Math.max(live?.editedAt ?? 0, updatedAt),
				dirty: 0,
				syncedServerTime: updatedAt,
			} as Row;
		});
	}
	return commit(table, changes);
}

function lookup<Row extends { clientKey: string; convexId?: string }>(
	rows: Row[],
) {
	const byId = new Map<string, Row>();
	const byKey = new Map<string, Row>();
	for (const row of rows) {
		if (row.convexId) byId.set(row.convexId, row);
		byKey.set(row.clientKey, row);
	}
	return ({ _id, clientKey }: { _id: string; clientKey?: string }) =>
		byId.get(_id) ?? (clientKey ? byKey.get(clientKey) : undefined);
}

type Bookmark = Pick<
	LocalBookmark,
	| "sectionIndex"
	| "blockIndex"
	| "offset"
	| "mark"
	| "isNear"
	| "label"
	| "createdAt"
	| "deletedAt"
> & {
	_id: string;
	clientKey?: string;
	labelUpdatedAt?: number;
};

export function mergeBookmarks(
	database: LibriumDatabase,
	remote: Bookmark[],
	snapshot: LocalBookmark[],
	bookId: string,
) {
	const find = lookup(snapshot);
	const changes: Changes<LocalBookmark> = new Map();
	for (const r of remote) {
		const local = find(r);
		if (r.deletedAt) {
			// Keep the tombstone so a stale list cannot bring it back.
			if (local && (!local.deletedAt || local.dirty)) {
				changes.set(local.clientKey, (row) =>
					row && (!row.deletedAt || row.dirty)
						? { ...row, deletedAt: r.deletedAt, dirty: 0 }
						: undefined,
				);
			}
		} else if (!local) {
			const clientKey = r.clientKey ?? `remote:${r._id}`;
			changes.set(clientKey, (row) =>
				row
					? undefined
					: {
							clientKey,
							bookId,
							sectionIndex: r.sectionIndex,
							blockIndex: r.blockIndex,
							offset: r.offset,
							mark: r.mark,
							isNear: r.isNear,
							label: r.label ?? undefined,
							createdAt: r.createdAt,
							dirty: 0,
							convexId: r._id,
							labelServerTime: r.labelUpdatedAt,
						},
			);
		} else if (!local.convexId) {
			// An offline create landed. A rename or delete may still be waiting.
			changes.set(local.clientKey, (row) =>
				row && !row.convexId
					? {
							...row,
							convexId: r._id,
							dirty: row.deletedAt || row.renameKey ? row.dirty : 0,
						}
					: undefined,
			);
		} else {
			const version = r.labelUpdatedAt ?? 0;
			const needsLabel = (row: LocalBookmark) =>
				!row.dirty && version > (row.labelServerTime ?? 0);
			// Without its words it can count in any text. The server knows them.
			const needsPlace = (row: LocalBookmark) => !row.mark && Boolean(r.mark);
			if (needsLabel(local) || needsPlace(local))
				changes.set(local.clientKey, (row) =>
					row && (needsLabel(row) || needsPlace(row))
						? {
								...row,
								...(needsLabel(row) && {
									label: r.label,
									labelServerTime: version,
								}),
								...(needsPlace(row) && {
									sectionIndex: r.sectionIndex,
									blockIndex: r.blockIndex,
									offset: r.offset,
									mark: r.mark,
									isNear: r.isNear,
								}),
							}
						: undefined,
				);
		}
	}
	return commit(database.bookmarks, changes);
}

type Collection = Remote & {
	_id: string;
	name: string;
	createdAt: number;
	nameEditedAt?: number;
	nameUpdatedAt?: number;
	createdServerTime?: number;
};

export function mergeCollections(
	database: LibriumDatabase,
	remote: Collection[],
	snapshot: LocalCollection[],
) {
	const find = lookup(snapshot);
	const changes: Changes<LocalCollection> = new Map();
	for (const r of remote) {
		const local = find(r);
		const version = r.nameUpdatedAt ?? r.updatedAt;
		if (r.deletedAt) {
			if (local && (!local.deletedAt || local.dirty)) {
				changes.set(local.clientKey, (row) =>
					row && (!row.deletedAt || row.dirty)
						? { ...row, deletedAt: r.deletedAt, dirty: 0, convexId: r._id }
						: undefined,
				);
			}
		} else if (!local) {
			changes.set(r.clientKey, (row) =>
				row
					? undefined
					: {
							clientKey: r.clientKey,
							name: r.name,
							createdAt: r.createdAt,
							nameEditedAt: r.nameEditedAt ?? 0,
							syncedServerTime: version,
							dirty: 0,
							convexId: r._id,
						},
			);
		} else if (!local.convexId) {
			changes.set(local.clientKey, (row) => {
				if (!row || row.convexId) return;
				// A pending rename was based on the original name, not a later one.
				const renamed = row.nameEditedAt > (row.createSent || row.createdAt);
				return {
					...row,
					convexId: r._id,
					syncedServerTime: renamed ? (r.createdServerTime ?? 0) : version,
					...(!renamed && !row.deletedAt
						? { name: r.name, dirty: 0 as const }
						: {}),
				};
			});
		} else {
			const needsName = (row: LocalCollection) =>
				!row.dirty && version > (row.syncedServerTime ?? 0);
			if (needsName(local))
				changes.set(local.clientKey, (row) =>
					row && needsName(row)
						? {
								...row,
								name: r.name,
								nameEditedAt: r.nameEditedAt ?? 0,
								syncedServerTime: version,
							}
						: undefined,
				);
		}
	}
	return commit(database.collections, changes);
}

type Membership = Remote & {
	_id: string;
	collectionId: string;
	bookId: string;
	createdAt: number;
};
const changedAt = (row: LocalCollectionBook) =>
	row.dirty ? (row.editedAt ?? row.createdAt) : 0;

// Two devices used to be able to leave two copies of one server row.
// Keep the one with the newest unsent change.
function uniqueMemberships(rows: LocalCollectionBook[]) {
	const byId = new Map<string, LocalCollectionBook>();
	const duplicates: string[] = [];
	for (const row of rows) {
		if (!row.convexId) continue;
		const twin = byId.get(row.convexId);
		const keep = twin && changedAt(twin) >= changedAt(row) ? twin : row;
		byId.set(row.convexId, keep);
		if (twin) duplicates.push((keep === row ? twin : row).clientKey);
	}
	return { byId, duplicates };
}

export async function mergeMemberships(
	database: LibriumDatabase,
	remote: Membership[],
	snapshot: LocalCollectionBook[],
	collections: LocalCollection[],
) {
	const table = database.collectionBooks;
	const { byId, duplicates } = uniqueMemberships(snapshot);
	if (duplicates.length) {
		await database.transaction("rw", table, async () => {
			const live = uniqueMemberships(await table.toArray());
			if (live.duplicates.length) await table.bulkDelete(live.duplicates);
		});
		// The live query will run again with the surviving rows.
		return;
	}
	const shelves = new Map(
		collections.flatMap((c) =>
			c.convexId ? [[c.convexId, c.clientKey] as const] : [],
		),
	);
	const byKey = new Map(snapshot.map((row) => [row.clientKey, row]));
	// A racing add from another device can have a different client key.
	const byPlace = new Map(
		snapshot.flatMap((row) =>
			row.convexId
				? []
				: [[`${row.collectionKey} ${row.bookId}`, row] as const],
		),
	);
	const changes: Changes<LocalCollectionBook> = new Map();
	for (const r of remote) {
		const collectionKey = shelves.get(r.collectionId);
		const local =
			byId.get(r._id) ??
			byKey.get(r.clientKey) ??
			byPlace.get(`${collectionKey} ${r.bookId}`);
		if (!local) {
			// Wait for the collection to merge. Even a removal carries the
			// server version needed to add this book again later.
			if (!collectionKey) continue;
			changes.set(r.clientKey, (row) =>
				row
					? undefined
					: {
							clientKey: r.clientKey,
							collectionKey,
							bookId: r.bookId,
							createdAt: r.createdAt,
							editedAt: r.updatedAt,
							syncedServerTime: r.updatedAt,
							deletedAt: r.deletedAt,
							dirty: 0,
							convexId: r._id,
						},
			);
		} else if (!r.deletedAt && !local.convexId) {
			changes.set(local.clientKey, (row) => {
				if (!row || row.convexId) return;
				const unchanged =
					!row.deletedAt &&
					(row.editedAt ?? row.createdAt) <=
						(local.editedAt ?? local.createdAt);
				return {
					...row,
					convexId: r._id,
					syncedServerTime: Math.max(row.syncedServerTime ?? 0, r.updatedAt),
					dirty: unchanged ? 0 : row.dirty,
				};
			});
		} else {
			const newer = (row: LocalCollectionBook) =>
				!row.dirty && r.updatedAt > (row.syncedServerTime ?? 0);
			if (newer(local))
				changes.set(local.clientKey, (row) =>
					row && newer(row)
						? {
								...row,
								convexId: r._id,
								syncedServerTime: r.updatedAt,
								editedAt: r.updatedAt,
								deletedAt: r.deletedAt,
							}
						: undefined,
				);
		}
	}
	await commit(table, changes);
}
