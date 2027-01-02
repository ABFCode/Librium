import { useConvex } from "convex/react";
import { useEffect } from "react";
import { editionOf, fileOfBook } from "../../convex/edition";
import { db, type LocalBook } from "../lib/db";

// After the book is open and has caught up with the server.
const LATER_MS = 6_000;

/** What was saved in this book before places had words gets them. Once. */
export const useDescribedPlaces = ({
	bookId,
	canQuery,
	remoteBook,
	localBook,
}: {
	bookId: string;
	canQuery: boolean;
	remoteBook:
		| { contentHash?: string; originalHash?: string }
		| null
		| undefined;
	localBook: LocalBook | null | undefined;
}) => {
	const convex = useConvex();
	const edition = remoteBook ? editionOf(fileOfBook(remoteBook)) : undefined;
	const isBare = Boolean(
		canQuery &&
			remoteBook &&
			localBook?.parserVersion &&
			!localBook.isDescribed &&
			localBook.edition === edition,
	);
	useEffect(() => {
		if (!isBare) {
			return;
		}
		const database = db;
		const timer = window.setTimeout(async () => {
			try {
				const { describeAll } = await import("../lib/describePlaces");
				await describeAll({ convex, database, bookId }, edition);
			} catch {
				// The next time that it is opened.
			}
		}, LATER_MS);
		return () => window.clearTimeout(timer);
	}, [isBare, edition, bookId, convex]);
};
