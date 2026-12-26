import { useAction, useConvex, useConvexAuth, useQuery } from "convex/react";
import {
	startTransition,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { api } from "../../convex/_generated/api";
import { useCollectionSync } from "../hooks/useCollectionSync";
import { useDismissable } from "../hooks/useDismissable";
import { useInPieces } from "../hooks/useInPieces";
import { usePendingUploadSync } from "../hooks/usePendingUploadSync";
import { usePersistedState } from "../hooks/usePersistedState";
import { useStatusSync } from "../hooks/useStatusSync";
import { useWaitingChanges } from "../hooks/useWaitingChanges";
import { authClient } from "../lib/auth-client";
import { addShares } from "../lib/bookText";
import {
	coverRound,
	fetchCovers,
	knownCovers,
	onCover,
	readyCovers,
	saveCovers,
} from "../lib/covers";
import {
	db,
	deleteLocalBook,
	type LocalBook,
	migrateLegacyDataForUser,
	purgeOrphanedContent,
	removeLocalContent,
} from "../lib/db";
import { rewriteEpubForExport } from "../lib/exportEpub";
import { useHasAnswers, useKeptTable, useLastAnswer } from "../lib/keep";
import { drawAhead } from "../lib/openBook/ahead";
import { placeFrom } from "../lib/openBook/picture";
import { progressOf } from "../lib/progress";
import { seedBookFromR2 } from "../lib/seedBook";
import { groupBySeries } from "../lib/series";
import {
	collectionShelf,
	isShelf,
	type LibrarySort,
	type Shelf,
	SORTS,
	shelfCollection,
} from "../lib/shelves";
import {
	effectiveStatus,
	type ReadingStatus,
	STATUS_OPTIONS,
	statusLabel,
} from "../lib/status";
import { download } from "../lib/transfer";
import { BookCard, BookRow, type LibraryBook } from "./BookCard";
import { CollectionPickerDialog } from "./CollectionPickerDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { type EditableBook, EditBookDialog } from "./EditBookDialog";
import { LibraryScene, type SceneBook } from "./LibraryScene";
import { LibraryShelves } from "./LibraryShelves";
import { LibraryToolbar } from "./LibraryToolbar";
import { ManageCollectionsDialog } from "./ManageCollectionsDialog";
import { ReadingHistoryDialog } from "./ReadingHistoryDialog";
import { RequireAuth } from "./RequireAuth";

// Grace period before purging a local book missing from the remote list —
// covers the moment between a fresh import's local write and the reactive
// remote list catching up.
const PURGE_GRACE_MS = 60_000;

// As many as stand side by side on a wide page.
const MAX_SCENE_BOOKS = 12;

const isSort = (value: string | null): value is LibrarySort =>
	value !== null && value in SORTS;
const isView = (value: string | null): value is "covers" | "list" =>
	value === "covers" || value === "list";

const asLibraryBook = (book: LocalBook): LibraryBook => ({
	_id: book.bookId,
	title: book.title,
	author: book.author,
	series: book.series,
	seriesIndex: book.seriesIndex,
	sectionCount: book.sectionCount,
	createdAt: book.addedAt,
	updatedAt: book.addedAt,
});

export function Library() {
	const libraryDb = db;
	const convex = useConvex();
	const { isAuthenticated } = useConvexAuth();
	const { data: authSession } = authClient.useSession();
	const canQuery = isAuthenticated;
	const pendingUploadSync = usePendingUploadSync(isAuthenticated);
	const deleteBook = useAction(api.books.deleteBook);

	// Local-first: the shelf renders from IndexedDB when the server list is
	// unavailable (offline); the remote list is authoritative when present.
	const remoteBooks = useQuery(api.books.listByOwner, canQuery ? {} : "skip");
	const localBooks = useKeptTable("books");
	const localProgress = useKeptTable("progress");
	const shownBooks = useLastAnswer("books", remoteBooks);
	const hasAnswers = useHasAnswers();

	useEffect(() => {
		const userId = authSession?.user?.id;
		if (!userId || !remoteBooks) {
			return;
		}
		void migrateLegacyDataForUser(
			userId,
			remoteBooks.map((book) => book._id as string),
			libraryDb,
		).catch(() => {
			// Leave the migration marker unset; the next library visit retries.
		});
	}, [authSession?.user?.id, remoteBooks]);

	const books: LibraryBook[] | undefined = useMemo(() => {
		if (remoteBooks) {
			return remoteBooks as LibraryBook[];
		}
		// This device's own dates would put them in another order for a moment.
		if (localBooks === undefined || !hasAnswers) {
			return undefined;
		}
		if (shownBooks) {
			// As it was, and what has been added since.
			const known = new Set(shownBooks.map((book) => book._id as string));
			return [
				...(shownBooks as LibraryBook[]),
				...localBooks.filter((b) => !known.has(b.bookId)).map(asLibraryBook),
			];
		}
		if (localBooks.length > 0) {
			const progressTimes = new Map(
				(localProgress ?? []).map((p) => [p.bookId, p.editedAt]),
			);
			return localBooks.map((b) => ({
				...asLibraryBook(b),
				updatedAt: progressTimes.get(b.bookId) ?? b.addedAt,
			}));
		}
		// Empty local shelf: online, wait for the server; offline, show empty.
		return canQuery ? undefined : [];
	}, [
		remoteBooks,
		shownBooks,
		hasAnswers,
		localBooks,
		localProgress,
		canQuery,
	]);

	const remoteEntries = useQuery(
		api.userBooks.listByUser,
		canQuery ? {} : "skip",
	);
	const progressEntries = useLastAnswer("progress", remoteEntries);
	useWaitingChanges({ books: remoteBooks, entries: remoteEntries });

	// Which books have their content cached on this device (parserVersion set
	// = full local parse; metadata-only shelf rows have it empty).
	const downloadedIds = useMemo(() => {
		const set = new Set<string>();
		for (const b of localBooks ?? []) {
			if (b.parserVersion) {
				set.add(b.bookId);
			}
		}
		return set;
	}, [localBooks]);

	// Bulk operations (global; per-book actions live in each card's menu).
	const [bulkStatus, setBulkStatus] = useState<string | null>(null);
	const [isMarkMenuOpen, setIsMarkMenuOpen] = useState(false);
	const markMenuRef = useRef<HTMLDivElement>(null);
	useDismissable(markMenuRef, isMarkMenuOpen, () => setIsMarkMenuOpen(false));

	// In-app confirmation dialog (replaces native window.confirm/prompt).
	type ConfirmRequest = {
		title: string;
		message: string;
		confirmLabel: string;
		danger?: boolean;
		requireText?: string;
		resolve: (ok: boolean) => void;
	};
	const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(
		null,
	);
	// Stable (useCallback) so the memoized BookCard's shallow prop compare
	// holds — otherwise every card re-renders on any Library state change.
	const askConfirm = useCallback(
		(opts: Omit<ConfirmRequest, "resolve">) =>
			new Promise<boolean>((resolve) =>
				setConfirmRequest((prev) => {
					// Never strand a pending caller: replacing an open dialog resolves
					// the displaced request as cancelled.
					prev?.resolve(false);
					return { ...opts, resolve };
				}),
			),
		[],
	);

	// Multi-select: covers toggle selection instead of opening the reader.
	const [isSelecting, setIsSelecting] = useState(false);
	const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
	const exitSelection = useCallback(() => {
		setIsSelecting(false);
		setSelectedIds(new Set());
	}, []);
	const toggleSelected = useCallback((bookId: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(bookId)) {
				next.delete(bookId);
			} else {
				next.add(bookId);
			}
			return next;
		});
	}, []);
	// Escape-to-exit-selection is registered below, after the overlay state
	// (pickerBookIds/editingBookId/isManageOpen) it must defer to is declared.

	// One list-parameterized implementation per bulk operation — the
	// whole-library and selection paths are thin wrappers, so behavior and
	// copy can't drift between them.
	const downloadBooks = async (list: LibraryBook[]) => {
		const targets = list.filter((b) => !downloadedIds.has(b._id));
		if (targets.length === 0 || bulkStatus) {
			return;
		}
		setError(null);
		let done = 0;
		for (const book of targets) {
			setBulkStatus(`Downloading… ${done}/${targets.length}`);
			try {
				await seedBookFromR2(convex, book._id, { database: libraryDb });
			} catch {
				// Skip failures (e.g. upload still pending); continue with the rest.
			}
			done += 1;
		}
		setBulkStatus(null);
	};

	const removeDownloadsFor = async (list: LibraryBook[], title: string) => {
		const targets = list.filter((b) => downloadedIds.has(b._id));
		if (targets.length === 0 || bulkStatus) {
			return;
		}
		const ok = await askConfirm({
			title,
			message: `Remove ${targets.length} downloaded book${targets.length === 1 ? "" : "s"} from this device? Your library, progress, and bookmarks are unaffected — books re-download when opened.`,
			confirmLabel: "Remove",
		});
		if (!ok) {
			return;
		}
		setError(null);
		setBulkStatus("Removing downloads…");
		for (const book of targets) {
			try {
				await removeLocalContent(book._id, libraryDb);
			} catch {
				// Continue; the reconcile pass can retry later.
			}
		}
		setBulkStatus(null);
	};

	const deleteBooks = async (list: LibraryBook[], title: string) => {
		if (list.length === 0 || bulkStatus) {
			return false;
		}
		const ok = await askConfirm({
			title,
			message: `This permanently deletes ${list.length} book${list.length === 1 ? "" : "s"} from your library and cloud backup, on every device.`,
			confirmLabel: "Delete",
			danger: true,
			requireText: "DELETE",
		});
		if (!ok) {
			return false;
		}
		setError(null);
		let done = 0;
		for (const book of list) {
			setBulkStatus(`Deleting… ${done}/${list.length}`);
			try {
				await deleteBook({ bookId: book._id as never });
				await deleteLocalBook(book._id, libraryDb).catch(() => {});
			} catch (err) {
				setError(
					err instanceof Error ? err.message : `Failed to delete ${book.title}`,
				);
			}
			done += 1;
		}
		setBulkStatus(null);
		return true;
	};

	// Durability escape hatch: pull raw EPUBs back out of R2 (egress is
	// free). Sequential to keep the browser's multi-download prompt tame.
	const exportBooks = async (list: LibraryBook[]) => {
		if (list.length === 0 || bulkStatus) {
			return;
		}
		setError(null);
		let done = 0;
		for (const book of list) {
			setBulkStatus(`Exporting… ${done}/${list.length}`);
			try {
				await handleDownload(book._id, book.title);
				// Give the browser breathing room between download triggers.
				await new Promise((resolve) => setTimeout(resolve, 600));
			} catch {
				// Skip failures (e.g. upload still pending); continue with the rest.
			}
			done += 1;
		}
		setBulkStatus(null);
	};

	// ── Selection bulk actions ─────────────────────────────────────────────────
	const selectedBooks = () =>
		(books ?? []).filter((book) => selectedIds.has(book._id));

	const handleSelectedDownload = () => downloadBooks(selectedBooks());
	const handleSelectedExport = () => exportBooks(selectedBooks());
	const handleSelectedRemoveDownloads = () =>
		removeDownloadsFor(selectedBooks(), "Remove downloads");
	const handleSelectedDelete = async () => {
		const deleted = await deleteBooks(selectedBooks(), "Delete selected books");
		if (deleted) {
			exitSelection();
		}
	};

	const [downloadingId, setDownloadingId] = useState<string | null>(null);
	const handleDeviceDownload = useCallback(
		async (bookId: string) => {
			try {
				setError(null);
				setDownloadingId(bookId);
				await seedBookFromR2(convex, bookId, { database: libraryDb });
			} catch (err) {
				setError(err instanceof Error ? err.message : "Download failed");
			} finally {
				setDownloadingId(null);
			}
		},
		[convex],
	);
	const handleRemoveDownload = useCallback(async (bookId: string) => {
		try {
			setError(null);
			await removeLocalContent(bookId, libraryDb);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Failed to remove download",
			);
		}
	}, []);

	// Covers: from this device, and from the server only for the rest.
	const round = useSyncExternalStore(onCover, coverRound);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a cover that came in is one more to show
	const coverUrls = useMemo(
		() => knownCovers(localBooks ?? []),
		[localBooks, round],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a cover that came in is one more to keep
	useEffect(() => {
		void saveCovers(localBooks ?? []);
	}, [localBooks, round]);
	// Which covers the server is asked for. It grows, but it doesn't shrink with
	// every cover that comes in, or each of them would be a new question.
	const [asked, setAsked] = useState<string[]>([]);
	useEffect(() => {
		if (!remoteBooks || localBooks === undefined) {
			return;
		}
		const known = new Set(asked);
		const more = remoteBooks
			.map((book) => book._id as string)
			.filter((id) => !coverUrls[id] && !known.has(id));
		if (more.length > 0) {
			setAsked([...asked, ...more]);
		}
	}, [remoteBooks, localBooks, coverUrls, asked]);
	const remoteCoverUrls = useQuery(
		api.books.getCoverUrls,
		canQuery && asked.length > 0 ? { bookIds: asked as never } : "skip",
	);
	useEffect(() => {
		if (!remoteCoverUrls || !remoteBooks) {
			return;
		}
		// The version is how a cover that was replaced later is noticed.
		fetchCovers(
			remoteBooks.flatMap(({ _id, coverUpdatedAt }) => {
				const url = remoteCoverUrls[_id];
				return url && !coverUrls[_id]
					? [{ bookId: _id as string, url, version: coverUpdatedAt }]
					: [];
			}),
		);
	}, [remoteCoverUrls, remoteBooks, coverUrls]);

	// Reconcile local ↔ remote: purge local copies of books deleted elsewhere,
	// and cache-fill shelf rows for books imported on another device.
	useEffect(() => {
		if (!remoteBooks || localBooks === undefined) {
			return;
		}
		const remoteIds = new Set(remoteBooks.map((b) => b._id as string));
		// This run reads a localBooks snapshot; if a seed/download writes a full
		// row while the loop is mid-flight, `cancelled` stops the stale run from
		// blindly overwriting it (React can't abort the IIFE), and the insert
		// below re-reads inside a transaction as a second guard.
		let cancelled = false;
		void (async () => {
			for (const local of localBooks) {
				if (cancelled) {
					return;
				}
				if (
					!remoteIds.has(local.bookId) &&
					Date.now() - local.addedAt > PURGE_GRACE_MS
				) {
					try {
						await deleteLocalBook(local.bookId, libraryDb);
					} catch {
						// Retried on the next reconcile.
					}
				}
			}
			const localById = new Map(localBooks.map((b) => [b.bookId, b]));
			for (const remote of remoteBooks) {
				if (cancelled) {
					return;
				}
				const id = remote._id as string;
				const local = localById.get(id);
				try {
					if (!local) {
						// Insert a metadata-only row only if one still doesn't exist —
						// a concurrent seed may have written a full row (with blocks +
						// cover) that a blind put() would demote to content-absent.
						await libraryDb.transaction("rw", libraryDb.books, async () => {
							if (await libraryDb.books.get(id)) {
								return;
							}
							await libraryDb.books.put({
								bookId: id,
								title: remote.title,
								author: remote.author ?? undefined,
								series: remote.series ?? undefined,
								seriesIndex: remote.seriesIndex ?? undefined,
								description: remote.description ?? undefined,
								sourceUrl: remote.sourceUrl ?? undefined,
								sectionCount: remote.sectionCount ?? 0,
								// Metadata-only row: blocks arrive via reader cache-fill; the
								// parser version applies only once blocks exist.
								parserVersion: "",
								addedAt: Date.now(),
							});
						});
						continue;
					}
					// Server-authoritative metadata: mirror drifted fields into the
					// local row (edits land here from this device or any other).
					const patch: Partial<LocalBook> = {};
					if (local.title !== remote.title) {
						patch.title = remote.title;
					}
					if ((local.author ?? null) !== (remote.author ?? null)) {
						patch.author = remote.author ?? undefined;
					}
					if ((local.series ?? null) !== (remote.series ?? null)) {
						patch.series = remote.series ?? undefined;
					}
					if ((local.seriesIndex ?? null) !== (remote.seriesIndex ?? null)) {
						patch.seriesIndex = remote.seriesIndex ?? undefined;
					}
					if ((local.description ?? null) !== (remote.description ?? null)) {
						patch.description = remote.description ?? undefined;
					}
					if ((local.sourceUrl ?? null) !== (remote.sourceUrl ?? null)) {
						patch.sourceUrl = remote.sourceUrl ?? undefined;
					}
					// Cover replaced elsewhere: drop the stale blob; the cover
					// cache-fill below re-fetches and stamps the new version.
					if (
						local.coverBlob &&
						remote.coverUpdatedAt !== undefined &&
						(local.coverVersion ?? 0) < remote.coverUpdatedAt
					) {
						patch.coverBlob = undefined;
						patch.coverType = undefined;
						patch.coverVersion = undefined;
					}
					if (Object.keys(patch).length > 0) {
						await libraryDb.books.update(id, patch);
					}
				} catch {
					// IndexedDB unavailable — shelf still renders from the server.
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [remoteBooks, localBooks]);

	// Sweep content rows with no shelf row (interrupted deletes, legacy dev
	// data) so the storage figure reflects the actual library. Once per visit:
	// running it inside the reconcile effect would re-scan the indexes on
	// every books-table write (each seed/delete in a bulk operation).
	useEffect(() => {
		void purgeOrphanedContent(libraryDb).catch(() => {
			// Best-effort hygiene; retried on the next visit.
		});
	}, []);

	const [query, setQuery] = useState("");
	const [sortBy, setSortBy] = usePersistedState<LibrarySort>(
		"library:order",
		"added",
		isSort,
	);
	const [view, setView] = usePersistedState("library:view", "covers", isView);
	const [shelf, setShelf] = usePersistedState<Shelf>(
		"library:shelf",
		"all",
		isShelf,
	);
	const [error, setError] = useState<string | null>(null);
	const [openMenuId, setOpenMenuId] = useState<string | null>(null);

	// Local-first explicit reading status (LWW sync).
	const { statusByBookId, setStatus } = useStatusSync({ canQuery });

	// Local-first collections (tombstone sync).
	const {
		collections,
		membershipsByBook,
		createCollection,
		renameCollection,
		deleteCollection,
		addBooks,
		removeBooks,
	} = useCollectionSync({ canQuery });
	// Books being organized in the picker (one from a card menu, many from
	// bulk select); null = closed.
	const [pickerBookIds, setPickerBookIds] = useState<string[] | null>(null);
	const [isManageOpen, setIsManageOpen] = useState(false);
	const [historyBookId, setHistoryBookId] = useState<string | null>(null);
	const historyBook = historyBookId
		? (books?.find((book) => book._id === historyBookId) ?? null)
		: null;
	const openPickerForBook = useCallback((bookId: string) => {
		setPickerBookIds([bookId]);
	}, []);
	const openReadingHistory = useCallback((bookId: string) => {
		setHistoryBookId(bookId);
	}, []);
	useEffect(() => {
		if (historyBookId && books && !historyBook) {
			setHistoryBookId(null);
		}
	}, [historyBookId, historyBook, books]);

	// Edit details: online-only, driven by the full server doc.
	const [editingBookId, setEditingBookId] = useState<string | null>(null);
	const editingBook = useMemo(
		() =>
			editingBookId
				? ((remoteBooks?.find((b) => (b._id as string) === editingBookId) ??
						null) as EditableBook | null)
				: null,
		[editingBookId, remoteBooks],
	);
	const openEditDetails = useCallback((bookId: string) => {
		setEditingBookId(bookId);
	}, []);

	// Escape exits multi-select — but only when no overlay is open, so a single
	// Escape dismissing a dialog doesn't also wipe the user's selection.
	useEffect(() => {
		if (!isSelecting) {
			return;
		}
		const handleKey = (event: KeyboardEvent) => {
			const overlayOpen =
				confirmRequest !== null ||
				pickerBookIds !== null ||
				editingBookId !== null ||
				isManageOpen ||
				historyBookId !== null;
			if (event.key === "Escape" && !overlayOpen) {
				exitSelection();
			}
		};
		window.addEventListener("keydown", handleKey);
		return () => window.removeEventListener("keydown", handleKey);
	}, [
		isSelecting,
		confirmRequest,
		pickerBookIds,
		editingBookId,
		isManageOpen,
		historyBookId,
		exitSelection,
	]);

	const countByCollection = useMemo(() => {
		const map = new Map<string, number>();
		for (const keys of membershipsByBook.values()) {
			for (const key of keys) {
				map.set(key, (map.get(key) ?? 0) + 1);
			}
		}
		return map;
	}, [membershipsByBook]);

	// A shelf for a collection that no longer exists (deleted here or elsewhere)
	// falls back to all books: an empty ghost shelf would look like a bug.
	const shelfCollectionKey = shelfCollection(shelf);
	useEffect(() => {
		if (
			shelfCollectionKey !== null &&
			collections !== undefined &&
			!collections.some((c) => c.clientKey === shelfCollectionKey)
		) {
			setShelf("all");
		}
	}, [shelfCollectionKey, collections, setShelf]);

	const progressByBookId = useMemo(() => {
		const map = new Map<
			string,
			{
				progress: number;
				sectionIndex: number;
				sectionFraction: number;
				lastReadAt: number | null;
				// Whether this device knows the exact place.
				isOwn: boolean;
			}
		>();
		const versions = new Map<string, number>();
		for (const entry of progressEntries ?? []) {
			// Of the place alone. updatedAt also moves when a status is set.
			versions.set(entry.bookId, entry.placeUpdatedAt ?? entry.updatedAt);
			map.set(entry.bookId, {
				progress: entry.lastBookFraction ?? entry.progress,
				sectionIndex: entry.lastSectionIndex,
				sectionFraction: entry.lastSectionFraction ?? 0,
				isOwn: false,
				lastReadAt: entry.lastReadAt ?? null,
			});
		}
		// What was read on this device since the server's answer, or all of it when
		// there is none.
		const counts = new Map(
			(localBooks ?? []).map((b) => [b.bookId, b.sectionCount]),
		);
		for (const p of localProgress ?? []) {
			const version = versions.get(p.bookId);
			if (version !== undefined && !p.dirty && p.syncedServerTime <= version) {
				const known = map.get(p.bookId);
				if (known) {
					known.isOwn = p.syncedServerTime === version;
					if (known.isOwn && p.bookFraction !== undefined) {
						known.progress = p.bookFraction;
					}
				}
				continue;
			}
			const total = counts.get(p.bookId) ?? 0;
			map.set(p.bookId, {
				progress: progressOf(p, total),
				sectionIndex: p.sectionIndex,
				sectionFraction: p.sectionFraction ?? 0,
				isOwn: true,
				lastReadAt: p.editedAt,
			});
		}
		return map;
	}, [progressEntries, localProgress, localBooks]);

	const byRecent = useCallback(
		(a: LibraryBook, b: LibraryBook) =>
			// Books nobody has read come after those someone has.
			(progressByBookId.get(b._id)?.lastReadAt ?? 0) -
				(progressByBookId.get(a._id)?.lastReadAt ?? 0) ||
			(b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0),
		[progressByBookId],
	);

	const statusOf = useCallback(
		(bookId: string): ReadingStatus =>
			effectiveStatus(
				statusByBookId.get(bookId) ?? null,
				progressByBookId.get(bookId)?.progress ?? 0,
			),
		[statusByBookId, progressByBookId],
	);

	const shelfCounts = useMemo(() => {
		if (!books) {
			return undefined;
		}
		const counts = new Map<Shelf, number>([["all", books.length]]);
		const add = (key: Shelf) => counts.set(key, (counts.get(key) ?? 0) + 1);
		for (const book of books) {
			add(statusOf(book._id));
			if (downloadedIds.has(book._id)) {
				add("device");
			}
			for (const key of membershipsByBook.get(book._id) ?? []) {
				add(collectionShelf(key));
			}
		}
		return counts;
	}, [books, statusOf, downloadedIds, membershipsByBook]);

	const search = query.trim().toLowerCase();
	const filteredBooks = useMemo(() => {
		if (!books) {
			return [];
		}
		// A search looks through everything, whichever shelf is open.
		if (search) {
			return books.filter(
				(book) =>
					book.title.toLowerCase().includes(search) ||
					(book.author ?? "").toLowerCase().includes(search),
			);
		}
		if (shelf === "all") {
			return books;
		}
		if (shelf === "device") {
			return books.filter((book) => downloadedIds.has(book._id));
		}
		return shelfCollectionKey !== null
			? books.filter((book) =>
					membershipsByBook.get(book._id)?.has(shelfCollectionKey),
				)
			: books.filter((book) => statusOf(book._id) === shelf);
	}, [
		books,
		search,
		shelf,
		shelfCollectionKey,
		statusOf,
		membershipsByBook,
		downloadedIds,
	]);

	const sortedBooks = useMemo(() => {
		const next = [...filteredBooks];
		if (sortBy === "recent") {
			next.sort(byRecent);
		} else if (sortBy === "added") {
			next.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
		} else if (sortBy === "length") {
			next.sort((a, b) => (b.sectionCount ?? 0) - (a.sectionCount ?? 0));
		} else if (sortBy === "title" || sortBy === "series") {
			// Series mode groups after sorting; title order is the stable base for
			// the standalone tail.
			next.sort((a, b) => a.title.localeCompare(b.title));
		} else if (sortBy === "author") {
			next.sort((a, b) => (a.author ?? "").localeCompare(b.author ?? ""));
		} else if (sortBy === "progress") {
			next.sort((a, b) => {
				const aProgress = progressByBookId.get(a._id)?.progress ?? 0;
				const bProgress = progressByBookId.get(b._id)?.progress ?? 0;
				return bProgress - aProgress;
			});
		}
		return next;
	}, [filteredBooks, progressByBookId, byRecent, sortBy]);

	// Where someone stopped, to the line, if it was on this device.
	const placeOfBook = useCallback(
		(bookId: string) => {
			const saved = localProgress?.find((p) => p.bookId === bookId);
			const known = progressByBookId.get(bookId);
			return known?.isOwn && saved?.sectionIndex === known.sectionIndex
				? saved && placeFrom(saved)
				: undefined;
		},
		[localProgress, progressByBookId],
	);

	// What to go on with: the books being read, or else some to begin.
	const sceneBooks = useMemo((): SceneBook[] | undefined => {
		// Before the progress is known, every book looks unread.
		if (!books || (canQuery && !progressEntries && !localProgress)) {
			return undefined;
		}
		const on = (status: ReadingStatus) =>
			books.filter((book) => statusOf(book._id) === status);
		const reading = on("reading").sort(byRecent);
		const next = reading.length
			? reading
			: on("want").sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
		return (next.length ? next : [...books].sort(byRecent))
			.slice(0, MAX_SCENE_BOOKS)
			.map((book) => ({
				book,
				progress: progressByBookId.get(book._id)?.progress ?? 0,
				sectionIndex: progressByBookId.get(book._id)?.sectionIndex ?? 0,
				place: placeOfBook(book._id),
				sectionFraction: progressByBookId.get(book._id)?.sectionFraction,
			}));
	}, [
		books,
		canQuery,
		progressEntries,
		localProgress,
		statusOf,
		byRecent,
		progressByBookId,
		placeOfBook,
	]);

	const shownNow = sortedBooks.slice(
		0,
		useInPieces(
			sortedBooks.length,
			[view, shelf, sortBy, search ? "found" : ""].join(),
		),
	);

	// The covers someone sees first.
	const firstCovers = sortedBooks
		.slice(0, 40)
		.map((book) => coverUrls[book._id] ?? "")
		.filter(Boolean)
		.join(" ");
	useEffect(() => {
		readyCovers(firstCovers.split(" ").filter(Boolean));
	}, [firstCovers]);

	// Once the page has settled, so that picking another book shows it at once.
	useEffect(() => {
		if (!sceneBooks) {
			return;
		}
		const settled = window.setTimeout(() => {
			drawAhead(
				sceneBooks.map(({ book, progress, sectionIndex, place }) => ({
					bookId: book._id,
					title: book.title,
					chapters: book.sectionCount ?? 0,
					sectionIndex,
					progress,
					place,
				})),
			);
		}, 1500);
		return () => window.clearTimeout(settled);
	}, [sceneBooks]);

	// Places saved before it was known how much of the text comes before them.
	useEffect(() => {
		const timer = window.setTimeout(
			() => void addShares().catch(() => {}),
			2000,
		);
		return () => window.clearTimeout(timer);
	}, []);

	const handleDelete = useCallback(
		async (bookId: string) => {
			const confirmDelete = await askConfirm({
				title: "Delete book",
				message:
					"Delete this book and its stored files? This removes it from your library and cloud backup, on every device.",
				confirmLabel: "Delete",
				danger: true,
			});
			if (!confirmDelete) {
				return;
			}
			try {
				setError(null);
				await deleteBook({ bookId: bookId as never });
				// Delete parity: purge this device's local copy too.
				await deleteLocalBook(bookId, libraryDb).catch(() => {});
			} catch (err) {
				setError(err instanceof Error ? err.message : "Failed to delete book");
			}
		},
		[askConfirm, deleteBook],
	);

	const handleDownload = useCallback(
		async (bookId: string, title: string) => {
			try {
				setError(null);
				const url = (await convex.query(api.books.getEpubUrl, {
					bookId: bookId as never,
				})) as string | null;
				if (!url) {
					setError("Unable to generate download link.");
					return;
				}
				// Fetch to a blob: the download attribute is ignored on cross-origin
				// URLs, so a direct link would save every book as the R2 key's
				// basename ("book.epub"). A blob URL is same-origin and names cleanly.
				const file = await download(url);
				// Bake the edited metadata (and replaced cover) into the exported
				// file — falls back to the raw R2 copy if the rewrite can't run.
				const raw = new Uint8Array(await file.arrayBuffer());
				const rewritten = await rewriteEpubForExport(raw, bookId);
				const blob = new Blob([rewritten], {
					type: "application/epub+zip",
				});
				const objectUrl = URL.createObjectURL(blob);
				const safeTitle =
					title
						.replace(/[\\/:*?"<>|]/g, "_")
						.trim()
						.slice(0, 120) || "book";
				const link = document.createElement("a");
				link.href = objectUrl;
				link.download = `${safeTitle}.epub`;
				document.body.appendChild(link);
				link.click();
				link.remove();
				window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Download failed");
			}
		},
		[convex],
	);

	const renderBook = (book: LibraryBook) => {
		const Item = view === "list" ? BookRow : BookCard;
		const entry = progressByBookId.get(book._id);
		return (
			<Item
				key={book._id}
				book={book}
				coverUrl={coverUrls?.[book._id] ?? undefined}
				progress={entry?.progress ?? 0}
				lastReadAt={entry?.lastReadAt ?? null}
				isDownloaded={downloadedIds.has(book._id)}
				isDownloading={downloadingId === book._id}
				isSelecting={isSelecting}
				isSelected={selectedIds.has(book._id)}
				isMenuOpen={openMenuId === book._id}
				explicitStatus={statusByBookId.get(book._id) ?? null}
				onSetStatus={setStatus}
				onAddToCollection={openPickerForBook}
				onEditDetails={openEditDetails}
				onViewHistory={openReadingHistory}
				onToggleSelect={toggleSelected}
				onMenuOpenChange={setOpenMenuId}
				onDeviceDownload={handleDeviceDownload}
				onRemoveDownload={handleRemoveDownload}
				onSaveEpub={handleDownload}
				onDelete={handleDelete}
			/>
		);
	};
	const renderBooks = (list: LibraryBook[]) =>
		view === "list" ? (
			<table className="book-table">
				<thead>
					<tr>
						<th className="book-row-cover" />
						<th>Title</th>
						<th>Progress</th>
						<th className="book-row-extra">Chapters</th>
						<th className="book-row-extra">Last read</th>
						<th className="book-row-menu">
							<span className="sr-only">Menu</span>
						</th>
					</tr>
				</thead>
				<tbody>{list.map(renderBook)}</tbody>
			</table>
		) : (
			<div className="book-grid">{list.map(renderBook)}</div>
		);
	const shelfName = search
		? "Found"
		: shelf === "all"
			? "All books"
			: shelf === "device"
				? "On this device"
				: shelfCollectionKey !== null
					? (collections?.find((c) => c.clientKey === shelfCollectionKey)
							?.name ?? "Collection")
					: statusLabel(shelf as ReadingStatus);

	return (
		<RequireAuth fallback={<LibraryPlaceholder />}>
			{confirmRequest ? (
				<ConfirmDialog
					title={confirmRequest.title}
					message={confirmRequest.message}
					confirmLabel={confirmRequest.confirmLabel}
					danger={confirmRequest.danger}
					requireText={confirmRequest.requireText}
					onConfirm={() => {
						confirmRequest.resolve(true);
						setConfirmRequest(null);
					}}
					onCancel={() => {
						confirmRequest.resolve(false);
						setConfirmRequest(null);
					}}
				/>
			) : null}
			{pickerBookIds !== null ? (
				<CollectionPickerDialog
					bookIds={pickerBookIds}
					collections={collections ?? []}
					membershipsByBook={membershipsByBook}
					onAdd={(key, ids) => void addBooks(key, ids)}
					onRemove={(key, ids) => void removeBooks(key, ids)}
					onCreate={createCollection}
					onClose={() => setPickerBookIds(null)}
				/>
			) : null}
			{editingBook ? (
				<EditBookDialog
					book={editingBook}
					coverUrl={coverUrls?.[editingBook._id]}
					onClose={() => setEditingBookId(null)}
				/>
			) : null}
			{isManageOpen ? (
				<ManageCollectionsDialog
					collections={collections ?? []}
					countByCollection={countByCollection}
					onCreate={(name) => void createCollection(name)}
					onRename={(key, name) => void renameCollection(key, name)}
					onDelete={(key, name) => {
						// Close Manage before confirming: both use `fixed inset-0 z-50`,
						// so a confirm rendered underneath would be unclickable and share
						// the Escape key. One modal open at a time.
						setIsManageOpen(false);
						void (async () => {
							const confirmed = await askConfirm({
								title: "Delete collection",
								message: `Delete "${name}"? The books themselves are untouched.`,
								confirmLabel: "Delete",
								danger: true,
							});
							if (confirmed) {
								await deleteCollection(key);
							}
						})();
					}}
					onClose={() => setIsManageOpen(false)}
				/>
			) : null}
			{historyBook ? (
				<ReadingHistoryDialog
					bookId={historyBook._id}
					bookTitle={historyBook.title}
					canQuery={canQuery}
					onClose={() => setHistoryBookId(null)}
				/>
			) : null}
			<div className="library">
				<LibraryScene books={sceneBooks} coverUrls={coverUrls} />
				{books?.length === 0 ? null : (
					<div className="library-body page-width">
						<LibraryShelves
							shelf={search ? null : shelf}
							onShelfChange={(next) => {
								setQuery("");
								setShelf(next);
							}}
							counts={shelfCounts}
							collections={collections ?? []}
							onEditCollections={() => setIsManageOpen(true)}
						/>
						<main className="min-w-0">
							<LibraryToolbar
								title={shelfName}
								query={query}
								onQueryChange={setQuery}
								sort={sortBy}
								onSortChange={setSortBy}
								view={view}
								onViewChange={setView}
								isSelecting={isSelecting}
								onToggleSelecting={() =>
									// Every card changes. The page stays usable meanwhile.
									startTransition(() =>
										isSelecting ? exitSelection() : setIsSelecting(true),
									)
								}
							/>
							{pendingUploadSync.pendingCount > 0 ? (
								<div className="library-note">
									<div className="min-w-0 flex-1">
										<div className="font-medium">
											{pendingUploadSync.isRetrying
												? "Backing up your library…"
												: `${pendingUploadSync.pendingCount} book${pendingUploadSync.pendingCount === 1 ? "" : "s"} not backed up yet. You can read ${pendingUploadSync.pendingCount === 1 ? "it" : "them"} on this device.`}
										</div>
										{pendingUploadSync.lastError ? (
											<div className="mt-0.5 truncate text-xs text-[var(--danger)]">
												{pendingUploadSync.lastError}
											</div>
										) : null}
									</div>
									<button
										type="button"
										className="btn btn-ghost text-xs"
										disabled={pendingUploadSync.isRetrying}
										onClick={() => void pendingUploadSync.retryAll()}
									>
										Retry backup
									</button>
								</div>
							) : null}
							{bulkStatus ? (
								<p className="library-note" role="status">
									{bulkStatus}
								</p>
							) : null}
							{error ? (
								<p className="library-note text-[var(--danger)]" role="alert">
									{error}
								</p>
							) : null}
							{!books ? (
								<PlaceholderBooks />
							) : filteredBooks.length === 0 ? (
								<p className="py-8 text-[var(--muted-2)]">
									{search
										? `No book matches "${query.trim()}".`
										: "Nothing on this shelf yet."}
								</p>
							) : sortBy === "series" ? (
								<div
									className={`book-groups ${view === "list" ? "is-list" : ""}`}
								>
									{groupBySeries(shownNow).map((group) => (
										<section
											key={group.series ?? "::standalone"}
											style={
												{
													"--books": group.series ? group.books.length : 99,
												} as React.CSSProperties
											}
										>
											<h3 className="book-group">
												<b>{group.series ?? "Other books"}</b>
												<span>{group.books.length}</span>
											</h3>
											{renderBooks(group.books)}
										</section>
									))}
								</div>
							) : (
								renderBooks(shownNow)
							)}
						</main>
					</div>
				)}
				{isSelecting ? (
					<div className="selection-bar">
						<b>{selectedIds.size} selected</b>
						<button
							type="button"
							className="tool"
							// Only the books on screen: selecting others would let an action
							// hit books that can't be seen or deselected.
							onClick={() =>
								setSelectedIds(new Set(filteredBooks.map((b) => b._id)))
							}
						>
							Select all
						</button>
						<span className="selection-rule" />
						<div className="relative" ref={markMenuRef}>
							<button
								type="button"
								className="tool"
								aria-expanded={isMarkMenuOpen}
								disabled={selectedIds.size === 0}
								onClick={() => setIsMarkMenuOpen((prev) => !prev)}
							>
								Move to shelf
							</button>
							{isMarkMenuOpen ? (
								<div className="menu selection-menu">
									{[
										...STATUS_OPTIONS,
										{ key: null, label: "Automatic" } as const,
									].map((option) => (
										<button
											type="button"
											key={option.label}
											className="menu-item"
											onClick={() => {
												setIsMarkMenuOpen(false);
												for (const id of selectedIds) {
													void setStatus(id, option.key);
												}
											}}
										>
											{option.label}
										</button>
									))}
								</div>
							) : null}
						</div>
						<button
							type="button"
							className="tool"
							disabled={selectedIds.size === 0}
							onClick={() => setPickerBookIds([...selectedIds])}
						>
							Add to collection
						</button>
						{(
							[
								["Download", handleSelectedDownload],
								["Remove downloads", handleSelectedRemoveDownloads],
								["Export EPUBs", handleSelectedExport],
								["Delete", handleSelectedDelete],
							] as const
						).map(([label, run]) => (
							<button
								key={label}
								type="button"
								className={`tool ${label === "Delete" ? "text-[var(--danger)]" : ""}`}
								disabled={bulkStatus !== null || selectedIds.size === 0}
								onClick={() => void run()}
							>
								{label}
							</button>
						))}
						<button type="button" className="tool" onClick={exitSelection}>
							Done
						</button>
					</div>
				) : null}
			</div>
		</RequireAuth>
	);
}

/** Plain covers where the books will be, so nothing moves when they arrive. */
const PlaceholderBooks = () => (
	<div role="status" aria-label="Loading your library" className="book-grid">
		{Array.from({ length: 12 }, (_, i) => (
			<div
				// biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders
				key={i}
				className="book-placeholder"
				style={{ opacity: 1 - i * 0.07 }}
			/>
		))}
	</div>
);

const LibraryPlaceholder = () => (
	<div className="library">
		<LibraryScene books={undefined} coverUrls={{}} />
		<div className="library-body page-width">
			<div />
			<main className="min-w-0 pt-16">
				<PlaceholderBooks />
			</main>
		</div>
	</div>
);
