import type { ConvexReactClient } from "convex/react";
import { api } from "../../convex/_generated/api";
import { editionOf, fileOfBook } from "../../convex/edition";
import { sha256Hex } from "./contentHash";
import {
	db,
	type LibriumDatabase,
	type LocalBook,
	saveImportedBook,
} from "./db";
import { placesOnServer } from "./describePlaces";
import { payloadToLocalBookInput } from "./localBook";
import { parseEpubOffThread } from "./parseEpubOffThread";
import { ensurePersistentStorage } from "./persistentStorage";
import { download } from "./transfer";

// The identity fields a re-parse must NOT overwrite — user-edited metadata and
// a replaced cover, both server-authoritative and mirrored locally. Pure so
// the field list is unit-tested (the real regression risk is forgetting to add
// a newly-introduced identity field here). Twin list: rewriteEpubCore.ts's
// ExportMetadata bakes these same fields into exported EPUBs — extend both.
// A replaced cover is preserved only when one exists locally, so a re-seed
// can still fill a missing cover.
export function bookIdentityPatch(existing: LocalBook): Partial<LocalBook> {
	return {
		title: existing.title,
		author: existing.author,
		series: existing.series,
		seriesIndex: existing.seriesIndex,
		description: existing.description,
		sourceUrl: existing.sourceUrl,
		detailsVersion: existing.detailsVersion,
		...(existing.coverBlob
			? {
					coverBlob: existing.coverBlob,
					coverType: existing.coverType,
					coverVersion: existing.coverVersion,
				}
			: {}),
	};
}

type SavedFile = {
	sectionCount?: number;
	contentHash?: string;
	originalHash?: string;
};

// Seed a book's content onto this device: download the raw EPUB from R2 and
// re-parse it locally (ROADMAP Phase 5). Used by the reader (automatic, on
// open) and the library's explicit "Download to this device" action.
// onProgress reports streamed download bytes (total from Content-Length,
// which is CORS-safelisted so R2 exposes it without extra headers).
export async function seedBookFromR2(
	convex: ConvexReactClient,
	bookId: string,
	opts?: {
		onProgress?: (loaded: number, total?: number) => void;
		database?: LibriumDatabase;
		// The reader already watches this book, and may have started signing
		// the download while the book details were in flight.
		saved?: SavedFile;
		url?: Promise<string | null>;
	},
) {
	const targetDb = opts?.database ?? db;
	const [url, saved, existing] = await Promise.all([
		opts?.url ??
			convex.query(api.books.getEpubUrl, { bookId: bookId as never }),
		opts?.saved ?? convex.query(api.books.getBook, { bookId: bookId as never }),
		targetDb.books.get(bookId),
	]);
	if (!url) {
		throw new Error("No backup copy is available for this book yet.");
	}
	const file = await download(url, opts?.onProgress);
	const bytes = new Uint8Array(await file.arrayBuffer());
	// A book can get a newer file at any moment, also between the two questions.
	if (saved?.originalHash && (await sha256Hex(bytes)) !== saved.contentHash) {
		throw new Error("This book was updated just now.");
	}
	const edition = editionOf(saved ? fileOfBook(saved) : "");
	// A saved place counts sections, on every device, as they were then.
	const payload = await parseEpubOffThread(bytes, {
		known:
			saved?.sectionCount ||
			(existing?.edition === edition ? existing?.sectionCount : undefined),
		backupHash: saved?.contentHash,
	});
	void convex
		.mutation(api.books.setSectionCount, {
			bookId: bookId as never,
			sectionCount: payload.sections.length,
			edition,
		})
		// The book can be read all the same.
		.catch((err) => console.warn("Chapter count not saved", err));
	// A re-parse refreshes *content*, never identity: the shelf row may carry
	// user-edited metadata and a replaced cover (server-authoritative, mirrored
	// locally) that the EPUB's embedded values must not resurrect.
	await saveImportedBook(
		payloadToLocalBookInput(bookId, payload, edition),
		targetDb,
		existing && bookIdentityPatch(existing),
		existing && existing.edition !== edition
			? await placesOnServer(convex, bookId)
			: undefined,
	);
	// A book's content now lives on this device — the moment persistence is
	// worth asking for (Safari evicts IndexedDB after ~7 idle days otherwise).
	// Deferred to here (not login) so the browser's prompt is self-explanatory.
	ensurePersistentStorage();
}
