import { useConvex } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Chapter } from "../lib/chapters";
import { db, PARSER_VERSION } from "../lib/db";
import { noteStep, reportProblem } from "../lib/deviceLog";
import { seedBookFromR2 } from "../lib/seedBook";

const RETRY_MS = 30_000;

type UseBookSeedArgs = {
	bookId: string;
	canQuery: boolean;
	remoteBook:
		| { epubKey?: string; sectionCount?: number; contentHash?: string }
		| null
		| undefined;
	parserVersion?: string;
	// Undefined while they are looked up.
	chapters: Chapter[] | undefined;
};

/**
 * Downloads a book this device doesn't have, or has as an older version of the
 * parser read it, and puts its text into IndexedDB.
 */
export const useBookSeed = ({
	bookId,
	canQuery,
	remoteBook,
	parserVersion,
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
	// Another try, by itself when there is a connection again.
	const [round, setRound] = useState(0);
	const retry = useCallback(() => setRound((count) => count + 1), []);
	useEffect(() => {
		if (!error) {
			return;
		}
		const timer = window.setTimeout(retry, RETRY_MS);
		window.addEventListener("online", retry);
		return () => {
			window.clearTimeout(timer);
			window.removeEventListener("online", retry);
		};
	}, [error, retry]);

	// Ask for the URL alongside the book details on a new device. A negative
	// answer may precede the upload finishing, so don't keep it for a retry.
	const pending = useRef<Promise<string | null> | undefined>(undefined);
	// A parser version change while a current copy is open can be part of
	// another tab replacing the chapters. Let that refresh finish instead
	// of racing it with a second download. Removing the copy resets this.
	const hasCurrentCopy = useRef(false);
	const hasText = Boolean(chapters?.length);
	const needsCopy =
		chapters !== undefined &&
		(chapters.length === 0 ||
			(Boolean(parserVersion) && parserVersion !== PARSER_VERSION));
	// biome-ignore lint/correctness/useExhaustiveDependencies: each round is a try
	useEffect(() => {
		if (!hasText) hasCurrentCopy.current = false;
		else if (parserVersion === PARSER_VERSION) hasCurrentCopy.current = true;
		if (!canQuery || !needsCopy || hasCurrentCopy.current || isBusy.current) {
			pending.current = undefined;
			return;
		}
		if (remoteBook === undefined) {
			pending.current ??= convex
				.query(api.books.getEpubUrl, { bookId: bookId as never })
				.catch(() => null);
			return;
		}
		const early = pending.current;
		pending.current = undefined;
		if (!remoteBook?.epubKey) return;
		const database = db;
		void (async () => {
			isBusy.current = true;
			setIsSeeding(true);
			setError(null);
			setProgress(null);
			noteStep("Fetching a book");
			let frame: number | undefined;
			let latest = 0;
			try {
				await seedBookFromR2(convex, bookId, {
					database,
					saved: remoteBook,
					url: early?.then(
						(url) =>
							url ??
							convex.query(api.books.getEpubUrl, { bookId: bookId as never }),
					),
					onProgress: (loaded, total) => {
						// A stream can deliver hundreds of chunks between paints.
						latest = loaded;
						if (!total || frame !== undefined) return;
						frame = requestAnimationFrame(() => {
							frame = undefined;
							setProgress({ loaded: latest, total });
						});
					},
				});
			} catch (err) {
				reportProblem("book", "A book couldn't be fetched and read", err);
				setError(err instanceof Error ? err.message : "Unknown error");
			} finally {
				if (frame !== undefined) cancelAnimationFrame(frame);
				isBusy.current = false;
				setIsSeeding(false);
				setProgress(null);
			}
		})();
	}, [
		canQuery,
		needsCopy,
		hasText,
		parserVersion,
		remoteBook,
		bookId,
		convex,
		round,
	]);

	return {
		isSeeding,
		error,
		retry,
		// 0 to 1. Undefined when nobody knows how large the file is.
		done: progress?.total
			? Math.min(1, progress.loaded / progress.total)
			: undefined,
	};
};
