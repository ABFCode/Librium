import type { ReactMutation } from "convex/react";
import type { api } from "../../convex/_generated/api";
import type { LibriumDatabase } from "./db";
import { getSyncDeviceInfo } from "./syncDevice";

// What was changed on this device and the server doesn't know yet goes out from
// two places: the reader, for the open book, and the library, for all of them.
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
		// No convexId and never sent: the merge pass drops it.
		if (!row.createSent) {
			return false;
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
		await live.modify((now) => {
			now.createSent = 1;
			// The first send carries the label. A later one may find
			// the bookmark already there and leave its label alone.
			if (now.renameKey === row.renameKey) {
				now.renameKey = undefined;
			}
		});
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
