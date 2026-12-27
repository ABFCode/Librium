// What runs on a simulated device: the app's own hooks for syncing, on the pages
// where the app uses them, without anything to look at.
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { api } from "../../../convex/_generated/api";
import { useBookmarkSync } from "../../hooks/useBookmarkSync";
import { useCollectionSync } from "../../hooks/useCollectionSync";
import { useHighlights } from "../../hooks/useHighlights";
import { useProgressSync } from "../../hooks/useProgressSync";
import { useShelfReconcile } from "../../hooks/useShelfReconcile";
import { useStatusSync } from "../../hooks/useStatusSync";
import { useTextRules } from "../../hooks/useTextRules";
import { useUserSettings } from "../../hooks/useUserSettings";
import { useWaitingChanges } from "../../hooks/useWaitingChanges";
import { activateUserDatabase, db } from "../../lib/db";
import { useKeptTable } from "../../lib/keep";
import { useConvexAuth, useQuery } from "./convexReact";

const useBooks = () => {
	const { isAuthenticated: canQuery } = useConvexAuth();
	const remoteBooks = useQuery(api.books.listByOwner, canQuery ? {} : "skip");
	return { canQuery, remoteBooks: remoteBooks as never };
};

const useLibrary = () => {
	const { canQuery, remoteBooks } = useBooks();
	const entries = useQuery(api.userBooks.listByUser, canQuery ? {} : "skip");
	const localBooks = useKeptTable("books");
	useShelfReconcile({ remoteBooks, localBooks });
	useWaitingChanges({ books: remoteBooks, entries: entries as never });
	return {
		status: useStatusSync({ canQuery }),
		shelves: useCollectionSync({ canQuery }),
		corrections: useTextRules({ canQuery }),
	};
};
const useReader = (bookId: string) => {
	const { isAuthenticated: canQuery } = useConvexAuth();
	return {
		place: useProgressSync({ bookId, canQuery }),
		marks: useBookmarkSync({ bookId, canQuery }),
		highlights: useHighlights({ bookId, canQuery }),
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
};

const LibraryPage = ({ onShow }: { onShow: (shown: Shown) => void }) => {
	const library = useLibrary();
	useLayoutEffect(() => onShow({ library }));
	return null;
};
const ReaderPage = ({
	bookId,
	onShow,
}: {
	bookId: string;
	onShow: (shown: Shown) => void;
}) => {
	const reader = useReader(bookId);
	const { remoteBooks } = useBooks();
	// Its text comes from the server, once. Before that there is nothing to read.
	const isHere = useLiveQuery(
		async () => Boolean((await db.books.get(bookId))?.parserVersion),
		[bookId],
	);
	const isListed = (remoteBooks as { _id: string }[] | undefined)?.some(
		({ _id }) => _id === bookId,
	);
	useEffect(() => {
		if (isListed && isHere === false) {
			void db.books.put({
				bookId,
				title: "",
				sectionCount: 1,
				parserVersion: "sim",
				addedAt: Date.now(),
			});
		}
	}, [bookId, isListed, isHere]);
	useLayoutEffect(() => onShow({ reader, bookId, isHere }));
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
		/** What an import leaves here, before its file is on the server. */
		importBook: async (bookId: string, title: string) => {
			await db.books.put({
				bookId,
				title,
				sectionCount: 1,
				parserVersion: "sim",
				addedAt: Date.now(),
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
