// What runs on a simulated device: the app's own hooks for syncing, on the pages
// where the app uses them, without anything to look at.
import { useLiveQuery } from "dexie-react-hooks";
import {
	useEffect,
	useLayoutEffect,
	useMemo,
	useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import { api } from "../../../convex/_generated/api";
import { editionOf, fileOfBook } from "../../../convex/edition";
import { useBookmarkSync } from "../../hooks/useBookmarkSync";
import { useCollectionSync } from "../../hooks/useCollectionSync";
import { useHighlights } from "../../hooks/useHighlights";
import { useProgressSync } from "../../hooks/useProgressSync";
import { useShelfReconcile } from "../../hooks/useShelfReconcile";
import { useStatusSync } from "../../hooks/useStatusSync";
import { useTextRules } from "../../hooks/useTextRules";
import { useUserSettings } from "../../hooks/useUserSettings";
import { useWaitingChanges } from "../../hooks/useWaitingChanges";
import { activateUserDatabase, db, saveImportedBook } from "../../lib/db";
import { useKeptTable } from "../../lib/keep";
import { useConvexAuth, useQuery } from "./convexReact";
import { fileOf, sectionsOf } from "./text";

const useBooks = () => {
	const { isAuthenticated: canQuery } = useConvexAuth();
	const remoteBooks = useQuery(api.books.listByOwner, canQuery ? {} : "skip");
	return { canQuery, remoteBooks: remoteBooks as never };
};

const useLibrary = () => {
	const { canQuery, remoteBooks } = useBooks();
	const status = useStatusSync({ canQuery });
	const localBooks = useKeptTable("books");
	useShelfReconcile({ remoteBooks, localBooks });
	useWaitingChanges({ books: remoteBooks, entries: status.remoteEntries });
	return {
		status,
		shelves: useCollectionSync({ canQuery }),
		corrections: useTextRules({ canQuery }),
	};
};
type Text = { edition?: string };
const useReader = (bookId: string, text: Text | null) => {
	const { isAuthenticated: canQuery } = useConvexAuth();
	return {
		place: useProgressSync({ bookId, canQuery, text }),
		marks: useBookmarkSync({ bookId, canQuery, text }),
		highlights: useHighlights({ bookId, canQuery, text }),
		settings: useUserSettings(),
		corrections: useTextRules({ canQuery }),
	};
};

export type Library = ReturnType<typeof useLibrary>;
export type Reader = ReturnType<typeof useReader>;
export type Shown = {
	library?: Library;
	reader?: Reader;
	bookId?: string;
	isHere?: boolean;
	// Of the text on the page.
	edition?: string;
};

const LibraryPage = ({ onShow }: { onShow: (shown: Shown) => void }) => {
	const library = useLibrary();
	useLayoutEffect(() => onShow({ library }));
	return null;
};
type ReaderPageProps = { bookId: string; onShow: (shown: Shown) => void };
type Hashes = { _id: string; contentHash?: string; originalHash?: string };
const ReaderPage = ({ bookId, onShow }: ReaderPageProps) => {
	const database = db;
	const { remoteBooks } = useBooks();
	// Its text comes from the server. Before that there is nothing to read, and when
	// the book gets a newer file, this device gets that.
	const text = useLiveQuery(async () => {
		const book = await database.books.get(bookId);
		return book?.parserVersion ? { edition: book.edition } : null;
	}, [bookId]);
	const book = (remoteBooks as Hashes[] | undefined)?.find(
		({ _id }) => _id === bookId,
	);
	const edition = book && editionOf(fileOfBook(book));
	const isOld = text && text.edition !== edition;
	const hash = book?.contentHash;
	useEffect(() => {
		if (hash && (text === null || isOld)) {
			void keepText(database, bookId, hash, edition);
		}
	}, [bookId, hash, edition, text, isOld]);
	return (
		<TextPage
			key={text ? `${text.edition}` : ""}
			bookId={bookId}
			isHere={Boolean(text)}
			text={text ?? undefined}
			onShow={onShow}
		/>
	);
};
const keepText = async (
	database: typeof db,
	bookId: string,
	hash: string,
	edition: string | undefined,
) => {
	const title = (await database.books.get(bookId))?.title ?? "";
	await saveImportedBook(
		{
			bookId,
			title,
			edition,
			sections: sectionsOf(fileOf(hash)),
			images: [],
		},
		database,
	);
};
// As the real reader, which starts again with another text.
const TextPage = ({
	bookId,
	text: { edition } = {},
	isHere,
	onShow,
}: ReaderPageProps & { text?: Text; isHere: boolean }) => {
	const text = useMemo(() => (isHere ? { edition } : null), [isHere, edition]);
	const reader = useReader(bookId, text);
	useLayoutEffect(() => onShow({ reader, bookId, isHere, edition }));
	return null;
};

/** page: a book, or null for the library. */
type Where = { user: string; page: string | null };

export const start = (
	container: Element,
	first: Where,
	onShow: (shown: Shown) => void,
) => {
	let where = first;
	const listeners = new Set<() => void>();
	const root = createRoot(container);
	// biome-ignore lint/correctness/noComponentHookFactories: rendered once
	const App = () => {
		const { user, page } = useSyncExternalStore(
			(listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			() => where,
		);
		return page === null ? (
			<LibraryPage key={user} onShow={onShow} />
		) : (
			<ReaderPage key={`${user} ${page}`} bookId={page} onShow={onShow} />
		);
	};
	activateUserDatabase(where.user);
	root.render(<App />);
	return {
		go: (next: Where) => {
			if (next.user !== where.user) {
				activateUserDatabase(next.user);
			}
			where = next;
			for (const listener of listeners) {
				listener();
			}
		},
		/** What updating a book leaves here. */
		updateBook: (bookId: string, hash: string, originalHash: string) =>
			keepText(
				db,
				bookId,
				hash,
				editionOf(fileOfBook({ contentHash: hash, originalHash })),
			),
		forgetWords: () =>
			db.transaction("rw", db.progress, db.bookmarks, async () => {
				await db.progress.toCollection().modify((row) => {
					row.mark = undefined;
				});
				await db.bookmarks.toCollection().modify((row) => {
					row.mark = undefined;
				});
			}),
		/** What an import leaves here, before its file is on the server. */
		importBook: async (bookId: string, title: string) => {
			await saveImportedBook({
				bookId,
				title,
				sections: sectionsOf(0),
				images: [],
			});
			await db.pendingUploads.put({
				bookId,
				fileName: title,
				blob: new Blob(),
				updatedAt: Date.now(),
			});
		},
		/** A row as another version of the app left it. */
		leave: (table: "collections" | "collectionBooks", row: object) =>
			db.table(table).put(structuredClone(row)),
		titles: async () =>
			(await db.books.toArray()).map(({ bookId, title }) => ({
				bookId,
				title,
			})),
		uploads: () => db.pendingUploads.toCollection().primaryKeys(),
		/** Everything of the account that is stored here. */
		stored: async () => ({
			progress: await db.progress.toArray(),
			bookmarks: await db.bookmarks.toArray(),
			bookStatus: await db.bookStatus.toArray(),
			collections: await db.collections.toArray(),
			collectionBooks: await db.collectionBooks.toArray(),
			settings: await db.settings.toArray(),
			textRules: await db.textRules.toArray(),
			highlights: await db.highlights.toArray(),
			books: (await db.books.toArray()).map(({ bookId }) => bookId),
		}),
	};
};
export type App = ReturnType<typeof start>;
