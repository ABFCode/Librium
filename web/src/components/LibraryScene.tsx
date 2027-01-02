import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { cleanerFor } from "../lib/bookCleaner";
import { blockAtShare, chapterAt } from "../lib/chapters";
import { db } from "../lib/db";
import {
	chapterSeen,
	pickBook,
	pickedBook,
	sawChapter,
} from "../lib/openBook/picked";
import { rememberOpenBook, roomOf } from "../lib/openBook/picture";
import type { Place } from "../lib/openBook/place";
import { Cover, type LibraryBook } from "./BookCard";
import { OpenBook, StillBook } from "./OpenBook";

export type SceneBook = {
	book: LibraryBook;
	progress: number;
	sectionIndex: number;
	// Unless the last word came from another device: then only how far that was.
	place?: Place;
	sectionFraction?: number;
};

type LibrarySceneProps = {
	// What to go on with, most recent first. undefined: not known yet.
	books: SceneBook[] | undefined;
	coverUrls: Record<string, string | null | undefined>;
};

const chaptersLeft = ({ book, sectionIndex, progress }: SceneBook): string => {
	const count = book.sectionCount ?? 0;
	const { total, left } = chapterSeen(book._id, sectionIndex) ?? {
		total: count,
		left: Math.max(0, count - sectionIndex - 1),
	};
	if (total === 0) {
		return "";
	}
	return progress > 0
		? `${left.toLocaleString()} left`
		: `${total.toLocaleString()} chapter${total === 1 ? "" : "s"}`;
};

/** The top of the library: the book you are in, and the others on the go. */
export const LibraryScene = ({ books, coverUrls }: LibrarySceneProps) => {
	const [chosenId, setChosenId] = useState(pickedBook);
	const current =
		books?.find((entry) => entry.book._id === chosenId) ?? books?.[0];
	const first = books?.[0]?.book._id;
	useEffect(() => {
		if (first) {
			rememberOpenBook(first);
		}
	}, [first]);
	// The real names of the chapters, for books this device has. All of them, so
	// that none appears late when another book is picked.
	const places = (books ?? []).map(
		({ book, sectionIndex, sectionFraction = 0, place }) => ({
			bookId: book._id,
			sectionIndex,
			blockIndex: place?.blockIndex,
			share: sectionFraction,
		}),
	);
	useLiveQuery(async () => {
		const contents = await db.contents.bulkGet(places.map((p) => p.bookId));
		for (const [i, place] of places.entries()) {
			const { bookId, sectionIndex, share } = place;
			const chapters = contents[i]?.chapters ?? [];
			const block =
				place.blockIndex ?? blockAtShare(chapters, sectionIndex, share);
			const index = chapterAt(chapters, sectionIndex, block);
			const { text: correct } = await cleanerFor(bookId);
			if (index >= 0) {
				sawChapter(bookId, {
					sectionIndex,
					title: correct(chapters[index].title),
					left: chapters.length - index - 1,
					total: chapters.length,
				});
			} else if (!contents[i]) {
				// From before there was a list of chapters. The next visit makes one.
				const section = await db.sections.get([bookId, sectionIndex]);
				if (section) {
					const total = books?.[i].book.sectionCount ?? 0;
					const left = Math.max(0, total - sectionIndex - 1);
					sawChapter(bookId, {
						sectionIndex,
						title: correct(section.title),
						left,
						total,
					});
				}
			}
		}
		// Something new each time, or the names would wait for another reason.
		return performance.now();
	}, [JSON.stringify(places)]);
	const chapterTitle =
		current && current.progress > 0
			? chapterSeen(current.book._id, current.sectionIndex)?.title
			: undefined;

	if (books?.length === 0) {
		return (
			<section className="scene is-full">
				<div className="scene-picture" aria-hidden="true">
					<StillBook view="full" />
				</div>
				<div className="scene-welcome page-width">
					<h1>Your library starts here</h1>
					<p>
						Add the books you have. They open on every device, even offline.
					</p>
					<div className="scene-actions">
						<Link className="pill" to="/import">
							Add books
						</Link>
						<Link className="scene-link" to="/discover">
							Browse free books
						</Link>
					</div>
				</div>
			</section>
		);
	}

	return (
		<section className="scene is-library">
			<OpenBook
				book={
					current
						? {
								bookId: current.book._id,
								title: current.book.title,
								chapters: current.book.sectionCount ?? 0,
								sectionIndex: current.sectionIndex,
								place: current.place,
								progress: current.progress,
								coverUrl: coverUrls[current.book._id] ?? undefined,
							}
						: null
				}
			/>
			{current ? (
				<div className="scene-now page-width">
					<h1
						title={current.book.title}
						className={roomOf(current.book.title) > 26 ? "is-long" : ""}
					>
						{current.book.title}
					</h1>
					{chapterTitle ? (
						<p className="scene-chapter">{chapterTitle}</p>
					) : null}
					<p>
						{current.progress > 0
							? `${Math.round(current.progress * 100)}% read`
							: (current.book.author ?? "Not started")}
					</p>
					<Link
						className="pill"
						to="/reader/$bookId"
						params={{ bookId: current.book._id }}
					>
						{current.progress === 0
							? "Start reading"
							: current.progress < 0.99
								? "Read on"
								: "Read again"}
					</Link>
				</div>
			) : null}
			{books ? (
				<fieldset className="scene-books page-width">
					<legend className="sr-only">Go on with</legend>
					{books.map((entry) => (
						<button
							key={entry.book._id}
							type="button"
							aria-pressed={entry === current}
							title={entry.book.title}
							onClick={() => {
								pickBook(entry.book._id);
								setChosenId(entry.book._id);
							}}
						>
							<Cover
								title={entry.book.title}
								url={coverUrls[entry.book._id] ?? undefined}
							/>
							<span className="sr-only">{entry.book.title}, </span>
							<small>{chaptersLeft(entry)}</small>
						</button>
					))}
				</fieldset>
			) : null}
		</section>
	);
};
