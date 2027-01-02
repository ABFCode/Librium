import type { ReactMutation } from "convex/react";
import type { Table } from "dexie";
import type { api } from "../../convex/_generated/api";
import type { LibriumDatabase, ReaderSettingField, SyncedRow } from "./db";
import { keepHere, progressHere, withWords } from "./places";
import { getSyncDeviceInfo } from "./syncDevice";

// What was changed on this device and the server doesn't know yet goes out from
// two places: the reader, for itself and the open book, and the library, for all.
// Both send it like this. What goes out is what is here at that moment: the server
// takes anything from the device that wrote last, so a row read earlier could put an
// old place over a new one. An error means it is still waiting, and the answer is
// whether anything was sent.

export type SendPlace = ReactMutation<typeof api.userBooks.updateProgress>;
export type SendBookmark = {
	create: ReactMutation<typeof api.bookmarks.createBookmark>;
	rename: ReactMutation<typeof api.bookmarks.renameBookmark>;
	remove: ReactMutation<typeof api.bookmarks.deleteBookmark>;
};

/**
 * What an answer means for a row that may have changed since it was sent. Two of them
 * can cross, from the reader and the library, or for two edits in a row. So its
 * version is only taken together with what it says: a value with the version of
 * another would never be put right.
 */
const settle = ({
	isChangedSince,
	isDirty,
	known,
	answered,
}: {
	isChangedSince: boolean;
	isDirty: boolean;
	known: number;
	answered: number;
}): "rebase" | "ignore" | "take" =>
	isDirty && isChangedSince
		? "rebase"
		: !isDirty && answered <= known
			? "ignore"
			: "take";

/** Refused when another device has saved a place that this one never saw. */
export const sendPlace = async (
	database: LibriumDatabase,
	bookId: string,
	send: SendPlace,
) => {
	const { row, mark } = await withWords(database, database.progress, bookId);
	if (!row?.dirty) {
		return false;
	}
	const device = getSyncDeviceInfo();
	const { editedAt } = row;
	const result = await send({
		bookId: bookId as never,
		lastSectionIndex: row.sectionIndex,
		lastBlockIndex: row.blockIndex,
		lastBlockOffset: row.blockOffset,
		lastSectionFraction: row.sectionFraction ?? 0,
		lastBookFraction: row.bookFraction,
		mark,
		knowsEditions: true,
		baseServerTime: row.syncedServerTime,
		deviceId: device.id,
		deviceKind: device.kind,
		edit: editedAt,
	});
	// That of another device may count in another edition.
	const lookUp = async () =>
		result.accepted
			? null
			: progressHere(database, {
					bookId,
					sectionIndex: result.lastSectionIndex,
					blockIndex: result.lastBlockIndex ?? 0,
					blockOffset: result.lastBlockOffset ?? 0,
					sectionFraction: result.lastSectionFraction ?? 0,
					bookFraction: result.lastBookFraction,
					mark: result.mark,
					editedAt: result.serverTime,
					dirty: 0,
					syncedServerTime: result.serverTime,
				});
	const live = database.progress.where("bookId").equals(bookId);
	await keepHere(database, bookId, database.progress, lookUp, (other) =>
		live.modify((p, ref) => {
			const verdict = settle({
				isChangedSince: p.editedAt > editedAt,
				isDirty: p.dirty === 1,
				known: p.syncedServerTime,
				answered: result.serverTime,
			});
			if (verdict === "rebase") {
				// A newer local edit is causally after this write. Accepted or
				// rejected, this device has now seen the returned version.
				p.syncedServerTime = Math.max(p.syncedServerTime, result.serverTime);
			} else if (verdict === "take") {
				// A rejection is a genuine foreign conflict (the server accepts
				// same-device stale bases), so adopting the echo is correct.
				if (other) {
					ref.value = other;
					return;
				}
				if (p.mark?.edition === row.mark?.edition) {
					// What was sent, which need not be what is here by now.
					p.sectionIndex = result.lastSectionIndex ?? row.sectionIndex;
					p.blockIndex = result.lastBlockIndex ?? row.blockIndex;
					p.blockOffset = result.lastBlockOffset ?? row.blockOffset;
					p.sectionFraction = result.lastSectionFraction ?? row.sectionFraction;
					p.bookFraction = result.lastBookFraction ?? row.bookFraction;
					p.mark = result.mark ?? mark;
				}
				// Otherwise the book was updated meanwhile, and its place moved with it.
				p.syncedServerTime = result.serverTime;
				p.dirty = 0;
			}
		}),
	);
	return true;
};

/** Removed, and never sent. Not if another tab has just begun to send it. */
const isUnheardOf = (row: {
	deletedAt?: number;
	convexId?: string;
	createSent?: number;
}) => Boolean(row.deletedAt && !row.convexId && !row.createSent);
/** The same for shelves, whose rows from an earlier version don't say. */
const isSurelyUnheardOf = (row: Parameters<typeof isUnheardOf>[0]) =>
	isUnheardOf(row) && row.createSent === 0;

/**
 * A bookmark that was made, renamed or removed. One that was changed again in the
 * meantime stays dirty, and the next pass sends the rest.
 */
export const sendBookmark = async (
	database: LibriumDatabase,
	clientKey: string,
	send: SendBookmark,
) => {
	const { row, mark } = await withWords(
		database,
		database.bookmarks,
		clientKey,
	);
	if (!row?.dirty) {
		return false;
	}
	const live = database.bookmarks.where("clientKey").equals(clientKey);
	if (row.deletedAt) {
		if (!row.convexId && !row.createSent) {
			// Made and removed before the server ever heard of it.
			await live.filter(isUnheardOf).delete();
			return false;
		}
		if (row.convexId) {
			await send.remove({ bookmarkId: row.convexId as never });
			// Keep the tombstone (now clean) until the merge observes the
			// server-side tombstone. Deleting the local row here opens a
			// resurrection window: a stale remote emission from before the
			// delete would match no local row and re-insert the dead
			// bookmark until the next emission purges it again.
			await live.modify((now) => {
				now.dirty = 0;
			});
			return true;
		}
		// Sent but unacknowledged (response lost, or an abandoned
		// pass): resend the idempotent create below to learn the
		// server id; the tombstone stays dirty and the next pass
		// deletes it.
	}
	if (row.convexId) {
		const renamed = await send.rename({
			bookmarkId: row.convexId as never,
			label: row.label,
			baseServerTime: row.labelServerTime ?? 0,
			deviceId: getSyncDeviceInfo().id,
			edit: row.renamedAt,
		});
		await live.modify((now) => {
			// Deleted or renamed again meanwhile: the next pass sends it.
			const isChangedSince = Boolean(
				now.deletedAt || now.renameKey !== row.renameKey,
			);
			const verdict = settle({
				isChangedSince,
				isDirty: now.dirty === 1,
				known: now.labelServerTime ?? 0,
				answered: renamed?.serverTime ?? 0,
			});
			if (verdict === "rebase") {
				now.labelServerTime = Math.max(
					now.labelServerTime ?? 0,
					renamed?.serverTime ?? 0,
				);
			} else if (verdict === "take") {
				if (renamed) {
					now.label = renamed.label;
					now.labelServerTime = renamed.serverTime;
				}
				now.renameKey = undefined;
				now.dirty = 0;
			}
		});
		return true;
	}
	if (!row.createSent) {
		const isThere = await live.modify((now) => {
			now.createSent = 1;
			// The first send carries the label. A later one may find
			// the bookmark already there and leave its label alone.
			if (now.renameKey === row.renameKey) {
				now.renameKey = undefined;
			}
		});
		if (!isThere) {
			return false;
		}
	}
	const id = await send.create({
		// Its own book, which need not be the open one.
		bookId: row.bookId as never,
		sectionIndex: row.sectionIndex,
		blockIndex: row.blockIndex,
		offset: row.offset,
		mark,
		knowsEditions: true,
		label: row.label,
		clientKey,
		createdAt: row.createdAt,
	});
	await live.modify((now) => {
		now.convexId = id as unknown as string;
		// A delete or rename may have landed during the create. Keep
		// it dirty so the next queued pass sends it.
		if (!now.deletedAt && !now.renameKey) {
			now.dirty = 0;
		}
	});
	return true;
};

export type SendLook = ReactMutation<typeof api.userSettings.upsert>;

/** How the reader looks, only the settings that were changed here. */
export const sendLook = async (database: LibriumDatabase, send: SendLook) => {
	const row = await database.settings.get("reader");
	if (!row || row.dirtyFields.length === 0) {
		return false;
	}
	const fields = [...row.dirtyFields];
	const pick = <T>(of: (field: ReaderSettingField) => T) =>
		Object.fromEntries(fields.map((field) => [field, of(field)]));
	const result = await send({
		...pick((field) => row[field]),
		baseVersions: pick((field) => row.syncedServerTimes[field] ?? 0),
		edits: pick((field) => row.fieldEditedAt?.[field] ?? 0),
		deviceId: getSyncDeviceInfo().id,
	});
	await database.settings
		.where("key")
		.equals("reader")
		.modify((live) => {
			const dirty = new Set(live.dirtyFields);
			for (const field of fields) {
				const known = live.syncedServerTimes[field] ?? 0;
				const answered = result.serverVersions[field];
				// Value equality is not enough to know a newer edit: an old
				// response for value X must not clear a re-edit back to X.
				const verdict = settle({
					isChangedSince:
						(live.fieldEditedAt?.[field] ?? 0) >
						(row.fieldEditedAt?.[field] ?? 0),
					isDirty: dirty.has(field),
					known,
					answered,
				});
				if (verdict === "rebase") {
					live.syncedServerTimes[field] = Math.max(known, answered);
				} else if (verdict === "take") {
					// Accepted fields may come back normalized (clamped/whitelisted),
					// and a rejected one lost to a genuine foreign write.
					live[field] = result.settings[field] as never;
					live.syncedServerTimes[field] = answered;
					dirty.delete(field);
				}
			}
			live.dirtyFields = [...dirty];
		});
	return true;
};

export type SendStatus = ReactMutation<typeof api.userBooks.updateStatus>;

export const sendStatus = async (
	database: LibriumDatabase,
	bookId: string,
	send: SendStatus,
) => {
	const row = await database.bookStatus.get(bookId);
	if (!row?.dirty) {
		return false;
	}
	const result = await send({
		bookId: bookId as never,
		status: row.status,
		baseServerTime: row.syncedServerTime,
		deviceId: getSyncDeviceInfo().id,
		edit: row.editedAt,
	});
	await database.bookStatus
		.where("bookId")
		.equals(bookId)
		.modify((live) => {
			const verdict = settle({
				isChangedSince: live.editedAt > row.editedAt,
				isDirty: live.dirty === 1,
				known: live.syncedServerTime ?? 0,
				answered: result.serverTime,
			});
			if (verdict === "rebase") {
				live.syncedServerTime = Math.max(
					live.syncedServerTime ?? 0,
					result.serverTime,
				);
			} else if (verdict === "take") {
				live.status = result.status;
				live.editedAt = result.accepted ? live.editedAt : result.serverTime;
				live.syncedServerTime = result.serverTime;
				live.dirty = 0;
			}
		});
	return true;
};

export type SendShelf = {
	create: ReactMutation<typeof api.collections.createCollection>;
	rename: ReactMutation<typeof api.collections.renameCollection>;
	remove: ReactMutation<typeof api.collections.deleteCollection>;
};

/** A collection that was made, renamed or removed. Its books go after it. */
export const sendShelf = async (
	database: LibriumDatabase,
	clientKey: string,
	send: SendShelf,
) => {
	const row = await database.collections.get(clientKey);
	if (!row?.dirty) {
		return false;
	}
	const live = database.collections.where("clientKey").equals(clientKey);
	const deviceId = getSyncDeviceInfo().id;
	if (isSurelyUnheardOf(row)) {
		// Its books go by themselves, for the same reason.
		await live.filter(isSurelyUnheardOf).delete();
		return false;
	}
	if (row.deletedAt && row.convexId) {
		await send.remove({ collectionId: row.convexId as never });
		// The tombstone stays until the server's list has one too. A list from
		// before it would bring the collection back.
		await live.modify({ dirty: 0 });
		return true;
	}
	let { convexId, createSent } = row;
	let base = row.syncedServerTime ?? 0;
	if (!convexId) {
		if (!createSent) {
			createSent = createSent === 0 ? row.nameEditedAt : row.createdAt;
			if (!(await live.modify({ createSent }))) {
				return false;
			}
		}
		// Sent before without an answer: the server finds it by its key, and leaves
		// its name alone.
		const created = await send.create({
			name: row.name,
			clientKey,
			createdAt: row.createdAt,
		});
		convexId = created.id as string;
		base = created.serverTime;
		await live.modify((now) => {
			now.convexId = convexId;
			now.syncedServerTime = Math.max(now.syncedServerTime ?? 0, base);
			if (!now.deletedAt && now.nameEditedAt <= (createSent ?? 0)) {
				now.dirty = 0;
			}
		});
		// Removed meanwhile or in the first place: the next pass sends that.
		if (row.deletedAt || row.nameEditedAt <= createSent) {
			return true;
		}
	}
	const renamed = await send.rename({
		collectionId: convexId as never,
		name: row.name,
		baseServerTime: base,
		deviceId,
		edit: row.nameEditedAt,
	});
	await live.modify((now) => {
		const verdict = settle({
			isChangedSince:
				now.nameEditedAt > row.nameEditedAt || Boolean(now.deletedAt),
			isDirty: now.dirty === 1,
			known: now.syncedServerTime ?? 0,
			answered: renamed.serverTime,
		});
		if (verdict === "rebase") {
			now.syncedServerTime = Math.max(
				now.syncedServerTime ?? 0,
				renamed.serverTime,
			);
		} else if (verdict === "take") {
			now.name = renamed.name;
			now.nameEditedAt = renamed.accepted
				? now.nameEditedAt
				: renamed.serverTime;
			now.syncedServerTime = renamed.serverTime;
			now.dirty = 0;
		}
	});
	return true;
};

export type SendShelfBook = {
	add: ReactMutation<typeof api.collections.addBookMembership>;
	remove: ReactMutation<typeof api.collections.removeBookMembership>;
};

/** A book that was put on a shelf or taken from it. */
export const sendShelfBook = async (
	database: LibriumDatabase,
	clientKey: string,
	send: SendShelfBook,
) => {
	const row = await database.collectionBooks.get(clientKey);
	if (!row?.dirty) {
		return false;
	}
	const live = database.collectionBooks.where("clientKey").equals(clientKey);
	const deviceId = getSyncDeviceInfo().id;
	const editedAt = row.editedAt ?? row.createdAt;
	const answer = (serverTime: number, isDeleted: boolean, convexId?: string) =>
		live.modify((now) => {
			now.convexId = convexId ?? now.convexId;
			const verdict = settle({
				// Then the next pass sends that.
				isChangedSince: (now.editedAt ?? now.createdAt) > editedAt,
				isDirty: now.dirty === 1,
				known: now.syncedServerTime ?? 0,
				answered: serverTime,
			});
			if (verdict === "rebase") {
				now.syncedServerTime = Math.max(now.syncedServerTime ?? 0, serverTime);
			} else if (verdict === "take") {
				now.deletedAt = isDeleted ? (now.deletedAt ?? Date.now()) : undefined;
				now.syncedServerTime = serverTime;
				now.dirty = 0;
			}
		});
	if (isSurelyUnheardOf(row)) {
		await live.filter(isSurelyUnheardOf).delete();
		return false;
	}
	if (row.deletedAt && row.convexId) {
		const removed = await send.remove({
			membershipId: row.convexId as never,
			baseServerTime: row.syncedServerTime ?? 0,
			deviceId,
			edit: editedAt,
		});
		await answer(
			removed?.serverTime ?? row.syncedServerTime ?? 0,
			removed?.deleted ?? true,
		);
		return true;
	}
	const collection = await database.collections.get(row.collectionKey);
	if (!collection) {
		await live.delete();
		return false;
	}
	if (!collection.convexId) {
		// Its collection was not acknowledged yet.
		return false;
	}
	if (!row.createSent && !(await live.modify({ createSent: 1 }))) {
		return false;
	}
	const added = await send.add({
		collectionId: collection.convexId as never,
		bookId: row.bookId as never,
		clientKey,
		createdAt: row.createdAt,
		baseServerTime: row.syncedServerTime ?? 0,
		deviceId,
		edit: editedAt,
	});
	if (added === null) {
		// The collection was deleted elsewhere while this was waiting.
		await live.delete();
		return true;
	}
	if (row.deletedAt) {
		// Sent once more only to learn its id. It is still to be removed.
		await live.modify((now) => {
			now.convexId = added.id as string;
			now.syncedServerTime = Math.max(
				now.syncedServerTime ?? 0,
				added.serverTime,
			);
		});
		return true;
	}
	await answer(added.serverTime, added.deleted, added.id as string);
	return true;
};

/** Something that one function saves as a whole, however it was changed. */
const sendWhole = async <Row extends SyncedRow>(
	table: Table<Row, string>,
	clientKey: string,
	// What an answer can say otherwise. By name: what isn't set is not in it.
	fields: Exclude<keyof Row, keyof SyncedRow>[],
	send: (
		row: Row,
		version: {
			isDeleted: boolean;
			createdAt: number;
			baseServerTime: number;
			deviceId: string;
			edit: number;
		},
	) => Promise<
		| ({ accepted: boolean; serverTime: number } & Partial<
				Omit<Row, keyof SyncedRow>
		  > & { deletedAt?: number })
		| null
	>,
) => {
	const row = await table.get(clientKey);
	if (!row?.dirty) {
		return false;
	}
	const saved = await send(row, {
		isDeleted: Boolean(row.deletedAt),
		createdAt: row.createdAt,
		baseServerTime: row.syncedServerTime,
		deviceId: getSyncDeviceInfo().id,
		edit: row.editedAt,
	});
	const live = table.where("clientKey").equals(clientKey);
	if (!saved) {
		// Its book is gone, and it went with it.
		await live.delete();
		return true;
	}
	await live.modify((now) => {
		const verdict = settle({
			// Changed again meanwhile: the next pass sends that. Not after a delete.
			isChangedSince: now.editedAt > row.editedAt && !saved.deletedAt,
			isDirty: now.dirty === 1,
			known: now.syncedServerTime,
			answered: saved.serverTime,
		});
		if (verdict === "rebase") {
			now.syncedServerTime = Math.max(now.syncedServerTime, saved.serverTime);
		} else if (verdict === "take") {
			for (const field of fields) {
				now[field] = (saved as unknown as Row)[field];
			}
			now.deletedAt = saved.deletedAt;
			now.syncedServerTime = saved.serverTime;
			now.dirty = 0;
		}
	});
	return true;
};

export type SendRule = ReactMutation<typeof api.textRules.save>;

/** A correction that was made, changed or deleted. */
export const sendRule = (
	database: LibriumDatabase,
	clientKey: string,
	send: SendRule,
) =>
	sendWhole(
		database.textRules,
		clientKey,
		["bookId", "series", "find", "replace", "isLine", "isOff"],
		(row, version) =>
			send({
				...version,
				clientKey,
				bookId: row.bookId as never,
				series: row.series,
				find: row.find,
				replace: row.replace,
				isLine: row.isLine,
				isOff: row.isOff,
			}),
	);

export type SendHighlight = ReactMutation<typeof api.highlights.save>;

/** Words that were marked, marked otherwise, or not any more. */
export const sendHighlight = (
	database: LibriumDatabase,
	clientKey: string,
	send: SendHighlight,
) =>
	sendWhole(
		database.highlights,
		clientKey,
		["text", "color", "note", "isNoteNew"],
		(row, version) =>
			send({
				...version,
				clientKey,
				bookId: row.bookId as never,
				sectionIndex: row.sectionIndex,
				fromBlock: row.fromBlock,
				fromOffset: row.fromOffset,
				toBlock: row.toBlock,
				toOffset: row.toOffset,
				text: row.text,
				before: row.before,
				after: row.after,
				edition: row.edition,
				progress: row.progress,
				chapter: row.chapter,
				color: row.color,
				note: row.note,
				changesNote: row.isNoteNew,
			}),
	);
