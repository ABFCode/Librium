import { useConvex } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { type Chapter, db, PARSER_VERSION } from "../lib/db";
import { noteStep, reportProblem } from "../lib/deviceLog";
import { seedBookFromR2 } from "../lib/seedBook";

type UseBookSeedArgs = {
	bookId: string;
	// Has a copy on the server that can be read.
	hasBackup: boolean;
	// Undefined while they are looked up.
	chapters: Chapter[] | undefined;
};

/**
 * Downloads a book this device doesn't have, or has as an older version of the
 * parser read it, and puts its text into IndexedDB.
 */
export const useBookSeed = ({
	bookId,
	hasBackup,
	chapters,
}: UseBookSeedArgs) => {
	const convex = useConvex();
	const [isSeeding, setIsSeeding] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [progress, setProgress] = useState<{
		loaded: number;
		total?: number;
	} | null>(null);
	const isBusy = useRef(false);

	useEffect(() => {
		if (!hasBackup || isBusy.current || chapters === undefined) {
			return;
		}
		void (async () => {
			const book = await db.books.get(bookId);
			const isStale =
				chapters.length > 0 &&
				!!book?.parserVersion &&
				book.parserVersion !== PARSER_VERSION;
			if (chapters.length > 0 && !isStale) {
				return;
			}
			isBusy.current = true;
			setIsSeeding(true);
			setError(null);
			setProgress(null);
			noteStep("Fetching a book");
			try {
				await seedBookFromR2(convex, bookId, {
					replace: isStale,
					onProgress: (loaded, total) => setProgress({ loaded, total }),
				});
			} catch (err) {
				reportProblem("book", "A book couldn't be fetched and read", err);
				setError(err instanceof Error ? err.message : "Unknown error");
			} finally {
				isBusy.current = false;
				setIsSeeding(false);
				setProgress(null);
			}
		})();
	}, [hasBackup, chapters, bookId, convex]);

	return {
		isSeeding,
		error,
		// 0 to 1. Undefined when nobody knows how large the file is.
		done: progress?.total
			? Math.min(1, progress.loaded / progress.total)
			: undefined,
	};
};
