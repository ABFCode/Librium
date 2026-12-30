import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { coverIsOlder, fetchCovers } from "../lib/covers";

type Books = FunctionReturnType<typeof api.books.listByOwner>;
type Batch = Pick<Books[number], "_id" | "coverUpdatedAt">[];

// Start downloading the first covers without waiting for the last URL to be
// signed. listByOwner already observes replacements, so release each group
// of signed URLs as soon as it has been handed to the download queue.
const BATCH_SIZE = 32;

export function useCoverDownloads(
	books: Books | undefined,
	known: Record<string, string> | undefined,
) {
	const [batch, setBatch] = useState<Batch | null>(null);
	const asked = useRef(new Map<string, number>());
	const urls = useQuery(
		api.books.getCoverUrls,
		books && batch ? { bookIds: batch.map((book) => book._id) } : "skip",
	);
	useEffect(() => {
		if (!books || !known) return;
		if (batch) {
			if (!urls) return;
			fetchCovers(
				batch.flatMap(({ _id, coverUpdatedAt }) => {
					asked.current.set(_id, coverUpdatedAt ?? 1);
					const url = urls[_id];
					return url ? [{ bookId: _id, url, version: coverUpdatedAt }] : [];
				}),
			);
		}
		const next: Batch = [];
		for (const { _id, coverKey, coverUpdatedAt } of books) {
			if (!coverKey || asked.current.get(_id) === (coverUpdatedAt ?? 1))
				continue;
			if (_id in known && !coverIsOlder(_id, coverUpdatedAt)) continue;
			next.push({ _id, coverUpdatedAt });
			if (next.length === BATCH_SIZE) break;
		}
		if (batch || next.length) setBatch(next.length ? next : null);
	}, [books, known, batch, urls]);
}
