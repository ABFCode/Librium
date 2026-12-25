import { useEffect, useRef, useState } from "react";
import { readBook } from "../lib/bookText";
import type { Chapter } from "../lib/db";
import {
	type SearchHits,
	type SectionText,
	searchBook,
} from "../lib/searchScan";

type UseBookSearchArgs = {
	bookId: string;
	chapters: Chapter[] | undefined;
	query: string;
	// Results after this may give something away.
	place: { sectionIndex: number; blockIndex: number };
};

/** Searches the whole book on this device, a moment after the last letter. */
export const useBookSearch = ({
	bookId,
	chapters,
	query,
	place,
}: UseBookSearchArgs) => {
	const [hits, setHits] = useState<SearchHits | null>(null);
	const [isSearching, setIsSearching] = useState(false);
	// The text is read once, and again when the book was.
	const book = useRef<{ chapters: Chapter[]; text: SectionText[] } | null>(
		null,
	);
	const wanted = query.trim();
	const { sectionIndex, blockIndex } = place;

	useEffect(() => {
		if (wanted.length < 2 || !chapters) {
			setHits(null);
			setIsSearching(false);
			return;
		}
		let isOver = false;
		const search = async () => {
			setIsSearching(true);
			if (book.current?.chapters !== chapters) {
				const text: SectionText[] = [];
				const isAll = await readBook(bookId, chapters, 100, (parts) => {
					for (const texts of parts) {
						text.push({ texts, lower: texts.map((t) => t.toLowerCase()) });
					}
					return !isOver;
				});
				if (!isAll) {
					return;
				}
				book.current = { chapters, text };
			}
			const found = await searchBook(
				book.current.text,
				wanted,
				{ sectionIndex, blockIndex },
				{
					pause: async () => {
						await new Promise((resolve) => setTimeout(resolve));
						return !isOver;
					},
				},
			);
			if (!isOver) {
				setHits(found);
				setIsSearching(false);
			}
		};
		const timer = window.setTimeout(() => void search(), 200);
		return () => {
			isOver = true;
			window.clearTimeout(timer);
		};
	}, [wanted, bookId, chapters, sectionIndex, blockIndex]);

	return { hits, isSearching };
};
