import type { ReactMutation } from "convex/react";
import type { api } from "../../convex/_generated/api";
import type { LibriumDatabase, ReaderSettingField } from "./db";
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

/** Refused when another device has saved a place that this one never saw. */
export const sendPlace = async (
	database: LibriumDatabase,
	bookId: string,
	send: SendPlace,
) => {
	const row = await database.progress.get(bookId);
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
		baseServerTime: row.syncedServerTime,
		deviceId: device.id,
		deviceKind: device.kind,
		edit: editedAt,
	});
	await database.progress
		.where("bookId")
		.equals(bookId)
		.modify((p) => {
			// A newer local edit is causally after this accepted write, so
			// rebase it onto the returned server version while keeping it dirty.
			// Accepted or rejected, this response proves the client has now
			// observed the returned server version. Rebase any newer local edit.
			p.syncedServerTime = Math.max(p.syncedServerTime, result.serverTime);
			// Only clear dirty if no newer local edit happened meanwhile. A
			// rejection is a genuine foreign conflict (the server accepts
			// same-device stale bases), so adopting the echo is correct.
			if (p.editedAt <= editedAt) {
				if (!result.accepted) {
					p.sectionIndex = result.lastSectionIndex;
					p.blockIndex = result.lastBlockIndex ?? 0;
					p.blockOffset = result.lastBlockOffset ?? 0;
					p.sectionFraction = result.lastSectionFraction ?? 0;
					p.bookFraction = result.lastBookFraction;
					p.editedAt = result.serverTime;
				}
				p.dirty = 0;
			}
		});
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
	const row = await database.bookmarks.get(clientKey);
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
			if (renamed) {
				now.labelServerTime = Math.max(
					now.labelServerTime ?? 0,
					renamed.serverTime,
				);
			}
			// Deleted or renamed again meanwhile: the next pass sends it.
			if (now.deletedAt || now.renameKey !== row.renameKey) {
				return;
			}
			if (renamed && !renamed.accepted) {
				now.label = renamed.label;
			}
			now.renameKey = undefined;
			now.dirty = 0;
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
				// Versions only ever advance — a late response must never
				// wind a field's synced version back below a newer one.
				live.syncedServerTimes[field] = Math.max(
					live.syncedServerTimes[field] ?? 0,
					result.serverVersions[field],
				);
				// Causal guard: only the response for the newest edit of
				// this field may settle it. Value equality is not enough —
				// an old response for value X must not clear a newer
				// re-edit back to X (the re-edit would then never push).
				if (
					(live.fieldEditedAt?.[field] ?? 0) > (row.fieldEditedAt?.[field] ?? 0)
				) {
					continue;
				}
				// With no newer local edit, the returned state is
				// authoritative either way: accepted fields may come back
				// normalized (clamped/whitelisted) and must be adopted, and
				// a rejected field lost to a genuine foreign write (the
				// server accepts same-device stale bases).
				live[field] = result.settings[field] as never;
				dirty.delete(field);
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
			live.syncedServerTime = Math.max(
				live.syncedServerTime ?? 0,
				result.serverTime,
			);
			// Only clear dirty if no newer local edit happened meanwhile.
			if (live.editedAt <= row.editedAt) {
				if (!result.accepted) {
					live.status = result.status;
					live.editedAt = result.serverTime;
				}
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
		now.syncedServerTime = Math.max(
			now.syncedServerTime ?? 0,
			renamed.serverTime,
		);
		// Only clear dirty if no newer local edit happened meanwhile.
		if (now.nameEditedAt <= row.nameEditedAt && !now.deletedAt) {
			if (!renamed.accepted) {
				now.name = renamed.name;
				now.nameEditedAt = renamed.serverTime;
			}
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
	const settle = (serverTime: number, isDeleted: boolean, convexId?: string) =>
		live.modify((now) => {
			now.convexId = convexId ?? now.convexId;
			now.syncedServerTime = Math.max(now.syncedServerTime ?? 0, serverTime);
			// Changed again during the round-trip: the next pass sends that.
			if ((now.editedAt ?? now.createdAt) <= editedAt) {
				now.deletedAt = isDeleted ? (now.deletedAt ?? Date.now()) : undefined;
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
		await settle(removed?.serverTime ?? 0, removed?.deleted ?? true);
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
	await settle(added.serverTime, added.deleted, added.id as string);
	return true;
};
