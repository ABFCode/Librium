import { useEffect, useRef, useState } from "react";
import { readBook } from "../lib/bookText";
import type { Chapter } from "../lib/chapters";
import {
	type SearchHits,
	type SectionText,
	searchBook,
} from "../lib/searchScan";
import type { Cleaner } from "../lib/textRules";

type UseBookSearchArgs = {
	bookId: string;
	// Others when the book was read again or is corrected otherwise.
	chapters: Chapter[] | undefined;
	cleaner: Cleaner;
	// Whether someone is about to search.
	isOpen: boolean;
	query: string;
	// Results after this may give something away.
	place: { sectionIndex: number; blockIndex: number };
};

/** Searches the whole book on this device, a moment after the last letter. */
export const useBookSearch = ({
	bookId,
	chapters,
	cleaner,
	isOpen,
	query,
	place,
}: UseBookSearchArgs) => {
	const [hits, setHits] = useState<SearchHits | null>(null);
	const [isSearching, setIsSearching] = useState(false);
	// The text is read once, and again when the book was. That takes a moment in a
	// book of thousands of chapters, so it begins before the first letter.
	const book = useRef<{
		chapters: Chapter[];
		text: Promise<SectionText[]>;
	} | null>(null);
	useEffect(() => {
		if (!isOpen || !chapters || book.current?.chapters === chapters) {
			return;
		}
		const text: SectionText[] = [];
		const reading = readBook(
			bookId,
			chapters,
			100,
			(parts) => {
				for (const texts of parts) {
					text.push({ texts, lower: texts.map((t) => t.toLowerCase()) });
				}
				// Not when the book has been read again meanwhile.
				return !book.current || book.current.chapters === chapters;
			},
			cleaner,
		);
		book.current = { chapters, text: reading.then(() => text) };
		// Without it nothing is found. The next time the panel opens it is tried again.
		reading.catch(() => {
			book.current = null;
		});
	}, [isOpen, bookId, chapters, cleaner]);
	const wanted = query.trim();
	const { sectionIndex, blockIndex } = place;

	useEffect(() => {
		if (!isOpen || wanted.length < 2 || !chapters) {
			setHits(null);
			setIsSearching(false);
			return;
		}
		let isOver = false;
		const search = async () => {
			setIsSearching(true);
			const text = await book.current?.text.catch(() => []);
			if (isOver || !text) {
				return;
			}
			const found = await searchBook(
				text,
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
	}, [isOpen, wanted, chapters, sectionIndex, blockIndex]);

	return { hits, isSearching };
};
