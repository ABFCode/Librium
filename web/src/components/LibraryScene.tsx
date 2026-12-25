import { Link } from "@tanstack/react-router";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { db } from "../lib/db";
import { Cover, type LibraryBook } from "./BookCard";
import { OpenBook, StillBook } from "./OpenBook";

export type SceneBook = {
	book: LibraryBook;
	progress: number;
	sectionIndex: number;
};

type LibrarySceneProps = {
	// What to go on with, most recent first. undefined: not known yet.
	books: SceneBook[] | undefined;
	coverUrls: Record<string, string | null | undefined>;
};

const chaptersLeft = ({ book, sectionIndex, progress }: SceneBook): string => {
	const total = book.sectionCount ?? 0;
	if (total === 0) {
		return "";
	}
	return progress > 0
		? `${Math.max(0, total - sectionIndex - 1).toLocaleString()} left`
		: `${total.toLocaleString()} chapter${total === 1 ? "" : "s"}`;
};

/** The top of the library: the book you are in, and the others on the go. */
export const LibraryScene = ({ books, coverUrls }: LibrarySceneProps) => {
	const [chosenId, setChosenId] = useState<string | null>(null);
	const current =
		books?.find((entry) => entry.book._id === chosenId) ?? books?.[0];
	// The real name of the chapter, when this device has the book.
	const chapterTitle = useLiveQuery(
		async () =>
			current && current.progress > 0
				? (await db.sections.get([current.book._id, current.sectionIndex]))
						?.title
				: undefined,
		[current?.book._id, current?.sectionIndex, current?.progress],
	);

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
					<Link className="pill" to="/import">
						Add books
					</Link>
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
								progress: current.progress,
								coverUrl: coverUrls[current.book._id] ?? undefined,
							}
						: null
				}
			/>
			{current ? (
				<div className="scene-now page-width">
					<h1 title={current.book.title}>{current.book.title}</h1>
					<p>
						{current.progress > 0
							? [chapterTitle, `${Math.round(current.progress * 100)}% read`]
									.filter(Boolean)
									.join(", ")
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
							onClick={() => setChosenId(entry.book._id)}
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
