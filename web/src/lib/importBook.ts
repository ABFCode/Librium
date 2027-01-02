import type { useConvex, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { editionOf, fileOfBook } from "../../convex/edition";
import { asChapters } from "./chapters";
import { sha256Hex } from "./contentHash";
import { convertTextOffThread, isTextImport } from "./convertTextOffThread";
import { deleteLocalBook, type LibriumDatabase, saveImportedBook } from "./db";
import { noteStep, reportProblem } from "./deviceLog";
import type { Importer } from "./importQueue";
import { payloadToLocalBookInput } from "./localBook";
import { INCOMPLETE_BOOK_MESSAGE } from "./noText";
import { findOlder } from "./olderBook";
import { parseEpubOffThread } from "./parseEpubOffThread";
import { ensurePersistentStorage } from "./persistentStorage";
import { isQuotaExceededError, quotaErrorMessage } from "./quotaErrors";
import { shrinkCover } from "./shrinkCover";
import { uploadBookAsset } from "./uploadBookAsset";

type ImportDeps = {
	convex: ReturnType<typeof useConvex>;
	registerImport: ReturnType<
		typeof useMutation<typeof api.books.registerImport>
	>;
	// The account's own database, held on to for the whole run.
	database: LibriumDatabase;
};

/** A file becomes a book: read here, saved here, then backed up to the cloud. */
export const makeImporter =
	({ convex, registerImport, database }: ImportDeps): Importer =>
	async (file, onSaved, isNew) => {
		noteStep("Adding a book");
		let bytes = new Uint8Array(await file.arrayBuffer());
		const textImport = isTextImport(file.name);

		// .txt/.md webnovel rips become real EPUBs first (spine text ingestion,
		// off-thread) and then ride the exact same pipeline — R2 gets a proper
		// EPUB, so seeding/export/metadata all work identically.
		if (textImport) {
			bytes = await convertTextOffThread(bytes, file.name);
		}
		// fileName keeps the source's name (provenance); fileSize describes the
		// bytes actually stored in R2 — for text imports that's the converted
		// EPUB, not the original rip.
		const storedSize = bytes.byteLength;
		const contentHash = await sha256Hex(bytes);
		// Blob construction snapshots the bytes before the EPUB buffer is
		// transferred to the parser worker. That avoids a second full in-memory
		// structured-clone while retaining an immutable upload/retry source.
		const epubBlob = new Blob([bytes], {
			type: "application/epub+zip",
		});

		// Parse entirely in the browser, off the main thread — a 2,000-chapter
		// webnovel no longer freezes the import UI. Original EPUBs can be re-read
		// from File if the worker chunk fails; generated text EPUBs retain the
		// existing non-transfer fallback to avoid converting twice.
		let payload = await parseEpubOffThread(
			bytes,
			textImport
				? undefined
				: {
						transfer: true,
						fallbackBytes: async () => new Uint8Array(await file.arrayBuffer()),
					},
		).catch((err: unknown) => {
			// The parser speaks of zip entries. What someone can act on is this.
			console.warn("Import: unreadable file", err);
			reportProblem("book", "A file couldn't be read as a book", err);
			if (err instanceof Error && err.message === INCOMPLETE_BOOK_MESSAGE) {
				throw err;
			}
			throw new Error("This file is damaged, or isn't an EPUB.");
		});
		const m = payload.metadata;
		if (!isNew) {
			const older = await findOlder(convex, database, {
				title: m.title || file.name,
				author: m.authors?.join(", "),
				contentHash,
				sections: payloadToLocalBookInput("", payload, undefined).sections,
			}).catch((err: unknown) => {
				// Then it is added, as if nothing like it was here.
				console.warn("Import: not compared", err);
				return null;
			});
			if (older) {
				return { older };
			}
		}
		if (payload.cover) {
			const { bytes, contentType } = payload.cover;
			const cover = await shrinkCover(new Blob([bytes], { type: contentType }));
			payload.cover = {
				contentType: cover.type,
				bytes: new Uint8Array(await cover.arrayBuffer()),
			};
		}

		// Register metadata first — the book exists (and is readable locally,
		// below) before any blob upload starts. The quota pre-check can refuse
		// here (nothing created yet); map it with the file's size so "this
		// book can never fit" reads differently from "storage is full".
		let bookId: string;
		let alreadyAttached = false;
		try {
			const registration = await registerImport({
				fileName: file.name,
				fileSize: storedSize,
				sectionCount: payload.sections.length,
				contentHash,
				metadata: {
					title: m.title,
					author:
						m.authors && m.authors.length > 0
							? m.authors.join(", ")
							: undefined,
					language: m.language,
					publisher: m.publisher,
					publishedAt: m.publishedAt,
					series: m.series,
					seriesIndex: m.seriesIndex,
					subjects: m.subjects,
					identifiers: m.identifiers,
				},
			});
			bookId = registration.bookId as unknown as string;
			alreadyAttached = registration.alreadyAttached;
		} catch (err) {
			const mapped = quotaErrorMessage(err, storedSize);
			if (!mapped) {
				reportProblem("book", "A book couldn't be registered", err);
			}
			throw mapped ? new Error(mapped) : err;
		}

		// It may be here already, from when fewer chapters were found in it. Places
		// saved since then count those.
		const saved = await convex
			.query(api.books.getBook, { bookId: bookId as never })
			.catch(() => null);
		const known = saved?.sectionCount;
		if (known && known !== payload.sections.length) {
			const again = await parseEpubOffThread(
				new Uint8Array(await epubBlob.arrayBuffer()),
				{ known },
			);
			payload = { ...again, cover: payload.cover };
		}

		// Local-first: the parsed book lands in IndexedDB immediately.
		try {
			await saveImportedBook(
				payloadToLocalBookInput(
					bookId,
					payload,
					editionOf(saved ? fileOfBook(saved) : ""),
				),
				database,
			);
			// Before its backup is written down, so that the library knows this one
			// is being taken care of and does not start a second upload.
			onSaved({
				bookId,
				title: m.title || file.name,
				chapters: asChapters(payload.sections).length,
				cover: payload.cover
					? new Blob([payload.cover.bytes], {
							type: payload.cover.contentType || "image/jpeg",
						})
					: undefined,
			});
			if (!alreadyAttached) {
				await database.pendingUploads.put({
					bookId,
					fileName: file.name,
					blob: epubBlob,
					updatedAt: Date.now(),
				});
			} else {
				// A previous attempt may have finalized remotely and crashed before
				// deleting its local staging row. Registration is the confirmation.
				await database.pendingUploads.delete(bookId);
			}
			// Content now lives on this device — ask to keep it (the browser's
			// prompt reads clearly here, unlike at login).
			ensurePersistentStorage();
		} catch (err) {
			reportProblem("book", "A book couldn't be kept on the device", err);
			// IndexedDB unavailable — the R2 backup below still works.
		}

		// Backup the master copy (raw EPUB + cover) to R2. Each upload is
		// verified and attached server-side (finalizeUpload) — quota is
		// enforced on the size R2 actually reports.
		try {
			if (!alreadyAttached) {
				await uploadBookAsset(convex, bookId, "epub", epubBlob);
				await database.pendingUploads.delete(bookId).catch(() => {});
			}
		} catch (err) {
			if (isQuotaExceededError(err)) {
				// A quota rejection is deterministic (retrying won't help), so a
				// half-created book must not survive it: without this cleanup the
				// metadata row syncs to every device as a phantom that can never
				// seed, and re-importing the file would create a duplicate.
				await convex
					.action(api.books.deleteBook, { bookId: bookId as never })
					.catch(() => {});
				await deleteLocalBook(bookId, database).catch(() => {});
				onSaved(null);
				throw new Error(
					quotaErrorMessage(err, storedSize) ?? "Cloud storage is full.",
				);
			}
			reportProblem("book", "A book couldn't be backed up", err);
			// Non-quota failures keep the local book and its staged raw EPUB. The
			// library's pending-upload sync retries this exact book ID later.
			await database.pendingUploads
				.update(bookId, {
					lastError: err instanceof Error ? err.message : "Cloud backup failed",
					updatedAt: Date.now(),
				})
				.catch(() => {});
			throw err;
		}
		// Cover problems must never fail an import whose EPUB is already
		// attached — the book is fully usable, and marking it "failed" invites
		// a retry that would create a duplicate. Surface a warning instead.
		let warning: string | undefined;
		if (!alreadyAttached && payload.cover) {
			try {
				const coverType = payload.cover.contentType || "image/jpeg";
				const { coverStamp } = await uploadBookAsset(
					convex,
					bookId,
					"cover",
					new Blob([payload.cover.bytes], { type: coverType }),
				);
				// Stamp the local cover with the server's coverUpdatedAt. Without
				// this the library reconcile sees coverVersion=undefined <
				// remote.coverUpdatedAt, drops the just-saved blob, and re-downloads
				// the identical bytes from R2.
				if (coverStamp) {
					await database.books
						.update(bookId, { coverVersion: coverStamp })
						.catch(() => {});
				}
			} catch (err) {
				warning = `Added without its cover. ${
					quotaErrorMessage(err) ??
					(err instanceof Error ? err.message : "the cover upload failed")
				}`;
			}
		}

		return { warning };
	};
