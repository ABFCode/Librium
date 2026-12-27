import type { LocalHighlight } from "../../lib/db";
import { asMarkdown, fileNameOf, shownText } from "../../lib/highlights";
import type { Cleaner } from "../../lib/textRules";
import { Icon } from "../Icon";

type HighlightListProps = {
	book: { title: string; author?: string };
	// In the order of the book. Undefined while they are looked up.
	highlights: LocalHighlight[] | undefined;
	cleaner: Cleaner;
	titleOf: (section: number, block: number) => string | undefined;
	chapterOf: (section: number, block: number) => number;
	onOpen: (highlight: LocalHighlight) => void;
	onEdit: (highlight: LocalHighlight) => void;
};

const save = (name: string, text: string) => {
	const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export const HighlightList = ({
	book,
	highlights,
	cleaner,
	titleOf,
	chapterOf,
	onOpen,
	onEdit,
}: HighlightListProps) => {
	if (!highlights) {
		return null;
	}
	if (highlights.length === 0) {
		return (
			<p className="reader-note">
				No highlights yet. Select words in the text and pick a color. A note can
				go with them.
			</p>
		);
	}
	const items = highlights.map((highlight) => ({
		highlight,
		chapter:
			titleOf(highlight.sectionIndex, highlight.fromBlock) ??
			"Untitled chapter",
		chapterId: chapterOf(highlight.sectionIndex, highlight.fromBlock),
		text: shownText(highlight, cleaner),
		note: highlight.note,
	}));
	return (
		<>
			<button
				type="button"
				className="reader-look-more is-export"
				onClick={() => save(fileNameOf(book.title), asMarkdown(book, items))}
			>
				<Icon name="download" size={18} />
				Save as a text file
				<small>{highlights.length.toLocaleString()}</small>
			</button>
			<div className="reader-list-box reader-scroll">
				{items.map(({ highlight, chapter, chapterId, text, note }, i) => (
					<div key={highlight.clientKey} className="reader-bookmark">
						<button
							type="button"
							className="reader-hit"
							onClick={() => onOpen(highlight)}
						>
							{chapterId === items[i - 1]?.chapterId ? null : (
								<small>{chapter}</small>
							)}
							<q className="reader-marked" data-color={highlight.color}>
								{text}
							</q>
							{note ? <span className="reader-noted">{note}</span> : null}
						</button>
						<button
							type="button"
							className="reader-icon"
							aria-label="Edit this highlight"
							onClick={() => onEdit(highlight)}
						>
							<Icon name="pencil" />
						</button>
					</div>
				))}
			</div>
		</>
	);
};
