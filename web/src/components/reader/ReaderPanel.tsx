import { useVirtualizer } from "@tanstack/react-virtual";
import {
	type KeyboardEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { readingTime } from "../../lib/bookText";
import { areNumbered, chapterName, findChapters } from "../../lib/chapterName";
import type { SearchHits, SearchMatch } from "../../lib/searchScan";
import { Icon } from "../Icon";

export type PanelTab = "chapters" | "search" | "saved";

const TABS: { key: PanelTab; label: string }[] = [
	{ key: "chapters", label: "Chapters" },
	{ key: "search", label: "Search" },
	{ key: "saved", label: "Saved" },
];

type ReaderPanelProps = {
	tab: PanelTab;
	onTab: (tab: PanelTab) => void;
	onClose: () => void;
	children: React.ReactNode;
};

/** Beside the text on a wide screen, over the lower part of it on a phone. */
export const ReaderPanel = ({
	tab,
	onTab,
	onClose,
	children,
}: ReaderPanelProps) => (
	<>
		<div
			className="reader-shade is-dark"
			aria-hidden="true"
			onClick={onClose}
		/>
		<aside
			className="reader-panel"
			aria-label="Chapters, search and what you saved"
		>
			<div className="reader-tabs" role="tablist">
				{TABS.map(({ key, label }) => (
					<button
						type="button"
						role="tab"
						key={key}
						aria-selected={tab === key}
						onClick={() => onTab(key)}
					>
						{label}
					</button>
				))}
				<button
					type="button"
					className="reader-icon"
					aria-label="Close panel"
					onClick={onClose}
				>
					<Icon name="close" size={20} />
				</button>
			</div>
			{children}
		</aside>
	</>
);

type FieldProps = {
	label: string;
	value: string;
	onChange: (value: string) => void;
	onEnter?: () => void;
	hasFocus: boolean;
};

const Field = ({ label, value, onChange, onEnter, hasFocus }: FieldProps) => {
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (hasFocus) {
			input.current?.focus({ preventScroll: true });
		}
	}, [hasFocus]);
	return (
		<div className="reader-field">
			<Icon name="search" size={18} />
			<input
				ref={input}
				type="text"
				autoComplete="off"
				enterKeyHint="go"
				aria-label={label}
				placeholder={label}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event: KeyboardEvent) => {
					if (event.key === "Enter") {
						onEnter?.();
					}
				}}
			/>
		</div>
	);
};

type ChapterListProps = {
	// Undefined while they are looked up.
	titles: string[] | undefined;
	// Words in each chapter, once they are counted.
	words?: number[];
	current: number;
	onChapter: (index: number) => void;
	hasFocus: boolean;
};

export const ChapterList = ({
	titles,
	words,
	current,
	onChapter,
	hasFocus,
}: ChapterListProps) => {
	const [query, setQuery] = useState("");
	const list = useRef<HTMLDivElement>(null);
	const found = useMemo(
		() => findChapters(titles ?? [], query),
		[titles, query],
	);
	// A book that numbers its chapters itself would have two numbers in each row.
	const hasNumbers = useMemo(() => areNumbered(titles ?? []), [titles]);
	const rows = useVirtualizer({
		count: found.length,
		getScrollElement: () => list.current,
		estimateSize: () => 46,
		overscan: 12,
	});
	const isFiltered = query.trim() !== "";
	useEffect(() => {
		if (isFiltered || current < 0) {
			list.current?.scrollTo(0, 0);
			return;
		}
		const frame = requestAnimationFrame(() =>
			rows.scrollToIndex(current, { align: "center" }),
		);
		return () => cancelAnimationFrame(frame);
	}, [isFiltered, current, rows]);

	return (
		<>
			<Field
				label="Chapter number or name"
				value={query}
				onChange={setQuery}
				onEnter={() => {
					if (isFiltered && found.length > 0) {
						onChapter(found[0]);
					}
				}}
				hasFocus={hasFocus}
			/>
			{titles && isFiltered && found.length === 0 ? (
				<p className="reader-note" role="status">
					Nothing found. This book has {titles.length.toLocaleString()}{" "}
					chapters.
				</p>
			) : isFiltered ? (
				<p className="reader-note is-wide-only">Enter opens the first one</p>
			) : null}
			<div className="reader-list-box reader-scroll" ref={list}>
				<div style={{ height: rows.getTotalSize(), position: "relative" }}>
					{rows.getVirtualItems().map((row) => {
						const index = found[row.index];
						const title = titles?.[index] ?? "";
						return (
							<button
								type="button"
								key={index}
								ref={rows.measureElement}
								data-index={row.index}
								data-chapter={index}
								aria-current={index === current ? "true" : undefined}
								className={`reader-row ${index < current ? "is-read" : ""} ${hasNumbers ? "" : "has-number"}`}
								style={{ transform: `translateY(${row.start}px)` }}
								onClick={() => onChapter(index)}
							>
								{hasNumbers ? null : (
									<small>{(index + 1).toLocaleString()}</small>
								)}
								<span>{title}</span>
								{words?.[index] ? (
									<small>{readingTime(words[index])}</small>
								) : null}
							</button>
						);
					})}
				</div>
			</div>
		</>
	);
};

type SearchListProps = {
	query: string;
	onQuery: (query: string) => void;
	hits: SearchHits | null;
	isSearching: boolean;
	titleOf: (section: number, block: number) => string | undefined;
	onMatch: (match: SearchMatch) => void;
	hasFocus: boolean;
};

export const SearchList = ({
	query,
	onQuery,
	hits,
	isSearching,
	titleOf,
	onMatch,
	hasFocus,
}: SearchListProps) => {
	// For this word only: the next one could give something away again.
	const [shownFor, setShownFor] = useState<string | null>(null);
	const isLaterShown = shownFor === query;
	const row = (match: SearchMatch) => (
		<button
			type="button"
			key={`${match.sectionIndex}-${match.blockIndex}`}
			className="reader-hit"
			onClick={() => onMatch(match)}
		>
			<small>
				{titleOf(match.sectionIndex, match.blockIndex) ??
					`Chapter ${match.sectionIndex + 1}`}
			</small>
			<q>
				{match.before}
				<mark>{match.match}</mark>
				{match.after}
			</q>
		</button>
	);
	const more = (count: number, shown: number) =>
		count > shown ? (
			<p className="reader-note">
				{(count - shown).toLocaleString()} more. Add a word to narrow it down.
			</p>
		) : null;
	return (
		<>
			<Field
				label="Search the whole book"
				value={query}
				onChange={onQuery}
				hasFocus={hasFocus}
			/>
			<div className="reader-list-box reader-scroll">
				{query.trim().length < 2 ? (
					<p className="reader-note">
						Results come from what you've read so far. Anything later stays
						hidden until you ask for it.
					</p>
				) : !hits ? (
					<p className="reader-note" role="status">
						{isSearching ? "Searching" : ""}
					</p>
				) : (
					<>
						<p className="reader-note" role="status">
							{hits.soFarCount === 0
								? hits.laterCount === 0
									? "Not in this book."
									: "Nothing in what you've read so far."
								: `${hits.soFarCount.toLocaleString()} up to where you are, nearest first`}
						</p>
						{hits.laterCount > 0 && !isLaterShown ? (
							<button
								type="button"
								className="reader-more"
								onClick={() => setShownFor(query)}
							>
								Show {hits.laterCount.toLocaleString()} from later on
							</button>
						) : null}
						{hits.soFar.map(row)}
						{more(hits.soFarCount, hits.soFar.length)}
						{isLaterShown ? (
							<>
								<p className="reader-note">
									{hits.laterCount.toLocaleString()} later on
								</p>
								{hits.later.map(row)}
								{more(hits.laterCount, hits.later.length)}
							</>
						) : null}
					</>
				)}
			</div>
		</>
	);
};

/** "Chapter 405" where a title has that, for places with little room. */
export const shortTitle = (title: string) => {
	const { label, name } = chapterName(title);
	return label ?? name;
};

export type SavedKind = "bookmarks" | "highlights";

/** Which of the two kinds of saved things the panel shows. */
export const SavedChoice = ({
	kind,
	onKind,
}: {
	kind: SavedKind;
	onKind: (kind: SavedKind) => void;
}) => (
	<fieldset className="reader-choice is-saved" aria-label="What to show">
		{(["bookmarks", "highlights"] as const).map((one) => (
			<button
				type="button"
				key={one}
				aria-pressed={one === kind}
				onClick={() => onKind(one)}
			>
				{one === "bookmarks" ? "Bookmarks" : "Highlights"}
			</button>
		))}
	</fieldset>
);
