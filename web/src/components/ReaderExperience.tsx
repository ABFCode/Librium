import { Link, useNavigate } from "@tanstack/react-router";
import { useConvexAuth, useQuery } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import type { CSSProperties } from "react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { api } from "../../convex/_generated/api";
import type { HighlightColor } from "../../convex/highlightColor";
import { useBookmarkSync } from "../hooks/useBookmarkSync";
import { useBookSearch } from "../hooks/useBookSearch";
import { useBookSeed } from "../hooks/useBookSeed";
import { useChapterImages } from "../hooks/useChapterImages";
import { useDescribedPlaces } from "../hooks/useDescribedPlaces";
import { useHighlights } from "../hooks/useHighlights";
import { startAtTop } from "../hooks/useInPieces";
import { useKeyboardRoom } from "../hooks/useKeyboardRoom";
import {
	COLORS,
	type Mark,
	markAt,
	rangeIn,
	useMarks,
} from "../hooks/useMarks";
import { type SpokenPlace, useNarrator } from "../hooks/useNarrator";
import { useProgressSync } from "../hooks/useProgressSync";
import { type Selected, useSelection } from "../hooks/useSelection";
import { useTextRules } from "../hooks/useTextRules";
import { useUserSettings } from "../hooks/useUserSettings";
import { readBlankLines } from "../lib/blankLines";
import { type BlockPayload, blockToText } from "../lib/blockText";
import { seriesBy } from "../lib/bookCleaner";
import { addShares, countChapters, readingTime } from "../lib/bookText";
import { chapterOpening } from "../lib/chapterOpening";
import {
	type Chapter,
	chapterAt,
	chapterKey,
	nextChapter,
	openable,
} from "../lib/chapters";
import {
	chaptersOf,
	contentsOf,
	db,
	deleteLocalBook,
	getLocalBlocks,
	type LocalBookmark,
	type LocalHighlight,
	type SyncedRow,
} from "../lib/db";
import { measure, measureSinceClick, noteStep } from "../lib/deviceLog";
import {
	findHighlight,
	inOrder,
	LONGEST_HIGHLIGHT,
	placeOf,
	shownText,
} from "../lib/highlights";
import { markText } from "../lib/markText";
import { drawAheadOnDevice } from "../lib/openBook/ahead";
import { pickBook, sawChapter } from "../lib/openBook/picked";
import { rememberOpenBook } from "../lib/openBook/picture";
import { progressAt } from "../lib/progress";
import {
	type Anchor,
	anchorOffset,
	blockAt,
	clamp01,
	findAnchor,
	lastInView,
	moveTo,
	offsetOf,
	type Place,
	pageWidth,
	settled,
	shareOf,
	type TextRange,
} from "../lib/readerAnchors";
import type { ReaderStart } from "../lib/readerStart";
import type { SearchMatch } from "../lib/searchScan";
import { type PageCounts, pagesAround, sheetAt, sheetsOf } from "../lib/sheets";
import { isAbout, isFor, makeCleaner, ownWords } from "../lib/textRules";
import { Icon } from "./Icon";
import { ReaderBlocks } from "./ReaderBlocks";
import { RequireAuth } from "./RequireAuth";
import { BookmarkList } from "./reader/BookmarkList";
import { type Correcting, Corrections } from "./reader/Corrections";
import { HighlightList } from "./reader/HighlightList";
import { MarkColors } from "./reader/MarkColors";
import { NoteSheet } from "./reader/NoteSheet";
import { Player } from "./reader/Player";
import { type ReaderLayout, ReaderLook } from "./reader/ReaderLook";
import {
	ChapterList,
	type PanelTab,
	ReaderPanel,
	SavedChoice,
	type SavedKind,
	SearchList,
	shortTitle,
} from "./reader/ReaderPanel";
import { SelectionBar } from "./reader/SelectionBar";

// Paragraph-shaped, for a chapter or a book on its way.
const ParagraphSkeleton = () => (
	<div className="reader-skeleton">
		{[94, 100, 97, 88, 99, 91, 58].map((width) => (
			<div key={width} style={{ width: `${width}%` }} />
		))}
	</div>
);

type ReaderChapter = Chapter & { _id: string };
const withKey = (bookId: string, chapter: Chapter): ReaderChapter => ({
	...chapter,
	_id: chapterKey(bookId, chapter),
});

/** A chapter, with the text of its whole section. */
type OpenText = { chapter: ReaderChapter; blocks: BlockPayload[] };
const NO_BLOCKS: BlockPayload[] = [];

// The part of a very long chapter that is drawn: the sheet with this block, and
// some above and below it. See lib/sheets.ts.
type Drawn = { id: string; block: number; up: number; down: number };

/** A highlight that was tapped, and where on the screen it is. */
type Tapped = {
	clientKey: string;
	top: number;
	bottom: number;
	middle: number;
};

/** A note that is being written, to a highlight or to words that become one. */
type Noting = Marked & { clientKey?: string };
/** All of a highlight but when it was made. */
type Marked = Omit<LocalHighlight, keyof SyncedRow | "bookId" | "isNoteNew">;
// The color of the last highlight, for a note to words that have none yet.
const COLOR_KEY = "librium:highlight-color";

type ReaderExperienceProps = {
	bookId: string;
	// What could be found before the reader opened. It only spares the wait.
	start?: ReaderStart | null;
	// The book has got a newer text. This one is over.
	onReplaced: () => void;
};

// The same as in reader.css. A touch screen keeps it when the phone is turned.
const PHONE_READER_MEDIA =
	"(max-width: 599px), (pointer: coarse) and (max-width: 899px)";
// Two pages side by side from here.
const SPREAD_WIDTH = 1040;
// How far a finger or a wheel goes before the bars hide or come back.
const BAR_SCROLL = 24;

// Not synced: a phone may turn pages while the computer scrolls.
const LAYOUT_KEY = "librium:reader-layout";
const savedLayout = (): ReaderLayout => {
	try {
		return localStorage.getItem(LAYOUT_KEY) === "pages" ? "pages" : "scroll";
	} catch {
		return "scroll";
	}
};

const useMedia = (query: string) => {
	const [matches, setMatches] = useState(
		() => window.matchMedia(query).matches,
	);
	useEffect(() => {
		const media = window.matchMedia(query);
		const update = () => setMatches(media.matches);
		update();
		media.addEventListener("change", update);
		return () => media.removeEventListener("change", update);
	}, [query]);
	return matches;
};

const lengthOf = (text: HTMLElement | null) =>
	`${text?.scrollWidth} ${text?.scrollHeight}`;

type Jump = {
	place: Place & { sectionFraction?: number };
	// The last page there is, or the very bottom.
	isEnd?: boolean;
	// To look something up. The bars come back, because they have the way back.
	isLookup?: boolean;
};

export function ReaderExperience({
	bookId,
	start,
	onReplaced,
}: ReaderExperienceProps) {
	const { isAuthenticated: canQuery } = useConvexAuth();
	const navigate = useNavigate();

	// ── The book ───────────────────────────────────────────────────────────
	const remoteBook = useQuery(
		api.books.getBook,
		canQuery ? { bookId: bookId as never } : "skip",
	);
	// Deleted, maybe on another device, while it is open here.
	useEffect(() => {
		if (!canQuery || remoteBook !== null) {
			return;
		}
		void deleteLocalBook(bookId, db)
			// The library tries again.
			.catch(() => {})
			.then(() => navigate({ to: "/library" }));
	}, [canQuery, remoteBook, bookId, navigate]);

	// The text always comes from this device. See useBookSeed for how it gets here.
	const contents = useLiveQuery(
		() => contentsOf(bookId),
		[bookId],
		start
			? { bookId, chapters: start.chapters, words: start.words }
			: undefined,
	);
	const ownChapters = contents?.chapters;
	const words = contents?.words;
	const localBook = useLiveQuery(
		() => db.books.get(bookId),
		[bookId],
		start?.book,
	);
	// Corrections, such as a name that was translated wrong. They change what is
	// shown and nothing else: all places count in the book's own text.
	const { rules, addRule, changeRule } = useTextRules({ canQuery });
	const series = localBook?.series?.trim() || undefined;
	const allRules = rules ?? start?.rules ?? [];
	const seriesOf = useLiveQuery(
		() => seriesBy(allRules.map((rule) => rule.bookId)),
		[allRules.map((rule) => rule.bookId).join()],
	);
	const ownRules = allRules.filter(
		(rule) => !rule.deletedAt && isFor(rule, { bookId, series }, seriesOf),
	);
	const rulesKey = JSON.stringify(
		ownRules.map(({ find, replace, isLine, isOff, createdAt }) => [
			find,
			replace,
			isLine,
			isOff,
			createdAt,
		]),
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: only when one of them says something else
	const cleaner = useMemo(
		() => makeCleaner(ownRules.filter((rule) => !rule.isOff)),
		[rulesKey, bookId, series],
	);
	const chapters = useMemo(
		() =>
			cleaner.isIdle
				? ownChapters
				: ownChapters?.map((chapter) => ({
						...chapter,
						title: cleaner.text(chapter.title),
					})),
		[ownChapters, cleaner],
	);
	const bookTitle = localBook?.title ?? remoteBook?.title ?? "";
	const sections = useMemo(
		() => chapters?.map((chapter) => withKey(bookId, chapter)),
		[chapters, bookId],
	);
	const titles = useMemo(
		() => sections?.map((section) => section.title),
		[sections],
	);
	const titleOf = useCallback(
		(section: number, block: number) =>
			chapters?.[chapterAt(chapters, section, block)]?.title,
		[chapters],
	);
	const seed = useBookSeed({
		bookId,
		canQuery,
		remoteBook,
		parserVersion: localBook?.parserVersion,
		edition: localBook?.edition,
		chapters,
	});
	useDescribedPlaces({ bookId, canQuery, remoteBook, localBook });
	// What the places on this page count in, from the first text on. When the book gets
	// another one, all of this starts again with that.
	const opened = useRef(start && { edition: start.book?.edition });
	if (!opened.current && localBook?.parserVersion && chapters?.length) {
		opened.current = { edition: localBook.edition };
	}
	const openedText = opened.current;
	const isReplaced = Boolean(
		openedText &&
			localBook?.parserVersion &&
			localBook.edition !== openedText.edition,
	);
	const latestReplaced = useRef(onReplaced);
	latestReplaced.current = onReplaced;
	useEffect(() => {
		if (isReplaced) {
			latestReplaced.current();
		}
	}, [isReplaced]);

	const {
		effectiveProgress: saved,
		saveProgress,
		hasAnswer,
		isAsking,
	} = useProgressSync({
		bookId,
		canQuery,
		initial: start?.progress,
		text: openedText,
	});
	const effectiveProgress = useMemo(
		() =>
			saved &&
			chapters && {
				...saved,
				chapter: chapterAt(chapters, saved.sectionIndex, saved.blockIndex),
			},
		[saved, chapters],
	);

	// The library will show this book next. Its picture is drawn now, at the
	// place where this visit began, so that a page can turn on the way back.
	useEffect(() => {
		rememberOpenBook(bookId);
		pickBook(null);
		const timer = window.setTimeout(
			() => void drawAheadOnDevice([bookId]),
			4000,
		);
		return () => window.clearTimeout(timer);
	}, [bookId]);
	useEffect(() => {
		if (!chapters?.length) {
			return;
		}
		const timer = window.setTimeout(
			() =>
				void countChapters(bookId)
					.then(() => addShares(bookId))
					.catch(() => {}),
			2500,
		);
		return () => window.clearTimeout(timer);
	}, [bookId, chapters]);
	/** How much of the book that is. Not known before its words were counted. */
	const shareAt = useMemo(
		() =>
			chapters && words?.length === chapters.length
				? progressAt(chapters, words)
				: () => undefined,
		[chapters, words],
	);

	// ── The look ───────────────────────────────────────────────────────────
	const [isLookOpen, setIsLookOpen] = useState(false);
	const settings = useUserSettings();
	const { theme, lineHeight, contentWidth, fontFamily, paragraphs } = settings;
	const fontSize = 16 + settings.fontScale * 2;
	const [layout, setLayout] = useState(savedLayout);
	const isPaged = layout === "pages";
	const [hasSpreadRoom, setHasSpreadRoom] = useState(false);
	// The first width measurement must not reposition a scrolling reader.
	const isSpread = isPaged && hasSpreadRoom;
	const isPhone = useMedia(PHONE_READER_MEDIA);
	const [panel, setPanel] = useState<PanelTab | null>(null);
	const [savedKind, setSavedKind] = useState<SavedKind>("bookmarks");
	const [correcting, setCorrecting] = useState<Correcting | null>(null);
	const [noting, setNoting] = useState<Noting | null>(null);
	const [isVoiceOpen, setIsVoiceOpen] = useState(false);
	const hasSheet = Boolean(correcting || noting || isVoiceOpen);
	const sheetOpen = useRef(hasSheet);
	sheetOpen.current = hasSheet;
	useKeyboardRoom(hasSheet);
	const [areBarsHidden, setAreBarsHidden] = useState(false);
	const isQuiet = areBarsHidden && !panel && !isLookOpen && !hasSheet;

	// ── The chapter ────────────────────────────────────────────────────────
	const startChapter = start?.chapters[start.index];
	const startId = startChapter ? chapterKey(bookId, startChapter) : null;
	const [sectionId, setSectionId] = useState(startId);
	// What is on the page. While the next chapter is fetched that is still the one
	// before, and nothing may be placed or saved by its text.
	const [text, setText] = useState<OpenText | null>(
		start && startChapter
			? { chapter: withKey(bookId, startChapter), blocks: start.blocks }
			: null,
	);
	const [drawn, setDrawn] = useState<Drawn>({
		id: startId ?? "",
		block: start?.place.blockIndex ?? 0,
		up: 0,
		down: 0,
	});
	const shownId = text?.chapter._id ?? null;
	const isLoaded = shownId === sectionId;
	const [isSlow, setIsSlow] = useState(false);
	const activeIndex = useMemo(
		() => sections?.findIndex((section) => section._id === sectionId) ?? -1,
		[sections, sectionId],
	);
	const active = sections?.[activeIndex];
	const orderIndex = active?.orderIndex ?? 0;
	// The same, also while the list of chapters is being replaced.
	const goal = useRef(active);
	goal.current = active ?? goal.current;
	const shownIndex = useMemo(
		() => sections?.findIndex((section) => section._id === shownId) ?? -1,
		[sections, shownId],
	);
	const shownTitle = sections?.[shownIndex]?.title;
	const ownBlocks = text?.blocks ?? NO_BLOCKS;
	const blocks = useMemo(() => cleaner.blocks(ownBlocks), [ownBlocks, cleaner]);
	const hasText = blocks.length > 0;
	const ownLines = useMemo(() => readBlankLines(ownBlocks), [ownBlocks]);
	const lines = useMemo(
		() => (blocks === ownBlocks ? ownLines : readBlankLines(blocks)),
		[blocks, ownBlocks, ownLines],
	);
	const { from, to, opening, sheets, shown, own } = useMemo(() => {
		const chapter: Partial<Chapter> = text?.chapter ?? {};
		const { from = 0, to = blocks.length, front = 0 } = chapter;
		const title = shownTitle ?? chapter.title ?? "";
		const own = blocks.slice(from, to);
		const top = Math.max(from, front);
		const {
			at = 0,
			skip,
			...name
		} = chapterOpening(title, blocks.slice(top, to));
		const start = top + at;
		const end = top + skip;
		return {
			from,
			to,
			own,
			opening: {
				...name,
				at: start,
				skip: end,
				// Beside the words that it stands in for.
				pictures: blocks
					.slice(start, end)
					.flatMap((block) => block.inlines ?? [])
					.flatMap(({ kind, src }) => (kind === "image" && src ? [src] : [])),
			},
			// By the book's own text. A sheet that begins elsewhere after a correction
			// would not have the place that someone is at.
			sheets: sheetsOf(ownBlocks, { from, to, whole: end }, ownLines.hasPause),
			shown: [...blocks.keys()].filter(
				(i) => !lines.blank.has(i) && (i < start || i >= end),
			),
		};
	}, [text, shownTitle, blocks, lines, ownBlocks, ownLines]);
	const around = sheetAt(sheets, drawn.id === shownId ? drawn.block : from);
	const { up, down } = drawn.id === shownId ? drawn : { up: 0, down: 0 };
	const firstSheet = Math.max(0, around - up);
	const lastSheet = Math.min(sheets.starts.length - 1, around + down);
	const hasStart = firstSheet === 0;
	const hasEnd = lastSheet === sheets.starts.length - 1;
	const range: TextRange = { shown, from, to, hasStart, hasEnd };
	const images = useChapterImages(bookId, own);
	const hasOpened = useRef(false);
	const chapterTitle = active?.title;
	const total = chapters?.length ?? 0;
	// So that the library has the chapter's name at once on the way back.
	useEffect(() => {
		if (chapterTitle) {
			sawChapter(bookId, {
				sectionIndex: orderIndex,
				title: chapterTitle,
				left: total - activeIndex - 1,
				total,
			});
		}
	}, [bookId, activeIndex, orderIndex, chapterTitle, total]);

	// For what runs outside of a render.
	const latest = useRef({
		text,
		goal: goal.current,
		range,
		sheets,
		firstSheet,
		lastSheet,
		drawn,
		shownId,
		sections,
		orderIndex,
		saved: effectiveProgress,
	});
	latest.current = {
		text,
		goal: goal.current,
		range,
		sheets,
		firstSheet,
		lastSheet,
		drawn: { id: shownId ?? "", block: sheets.starts[around], up, down },
		shownId,
		sections,
		orderIndex,
		saved: effectiveProgress,
	};

	// Where to go in the chapter that is being fetched, or in the part of it that
	// is being drawn.
	const pendingJump = useRef<Jump | null>(null);
	useEffect(() => {
		if (isLoaded || !active) {
			return;
		}
		const show = (next: BlockPayload[]) => {
			const block =
				pendingJump.current?.place.blockIndex ??
				(latest.current.saved?.chapter === activeIndex
					? latest.current.saved.blockIndex
					: 0);
			setDrawn({ id: active._id, block, up: 0, down: 0 });
			setText({ chapter: active, blocks: next });
		};
		if (text?.chapter.orderIndex === active.orderIndex) {
			show(text.blocks);
			return;
		}
		let isGone = false;
		const slow = window.setTimeout(() => setIsSlow(true), 250);
		const began = performance.now();
		void getLocalBlocks(bookId, active.orderIndex)
			.then((next) => {
				if (next && !isGone) {
					show(next as BlockPayload[]);
					if (hasOpened.current) {
						noteStep("Changed chapter");
						requestAnimationFrame(() => measure("chapter", began));
					}
				}
			})
			.finally(() => {
				window.clearTimeout(slow);
				setIsSlow(false);
			});
		return () => {
			isGone = true;
			window.clearTimeout(slow);
		};
	}, [isLoaded, bookId, active, activeIndex, text]);

	// ── The place in it ────────────────────────────────────────────────────
	const scroller = useRef<HTMLDivElement>(null);
	const canShowText = effectiveProgress !== undefined || !sectionId;
	// Only once it is on the page. While the sign-in is being checked, which on a bad
	// connection takes seconds, nothing of this is, and what listens to it would
	// have found nothing to listen to.
	const [view, setView] = useState<HTMLDivElement | null>(null);
	useEffect(() => {
		if (hasText && view && !hasOpened.current) {
			hasOpened.current = true;
			noteStep("The book is open");
			// Allow a frame for the positioned chapter to paint.
			requestAnimationFrame(() =>
				requestAnimationFrame(() => {
					if (view.isConnected) measureSinceClick("openBook");
				}),
			);
		}
	}, [hasText, view]);

	const isScrollerThere = canShowText && view !== null;
	const takeView = useCallback((element: HTMLDivElement | null) => {
		scroller.current = element;
		setView(element);
	}, []);
	const columns = useRef<HTMLDivElement>(null);
	const lastPage = useRef<HTMLElement>(null);
	// What the text is held at when its lines change, and what is saved.
	const held = useRef<Anchor | null>(null);
	// Where the view was put. Anywhere else, someone scrolled.
	const putAt = useRef(0);
	const hasMoved = useRef(false);
	// Whether anyone has touched anything since. The text also shifts by itself,
	// when its typeface or a picture above it arrives.
	const isTouched = useRef(false);
	// In pages: one is on its way to putAt.
	const isTurning = useRef(false);
	const [page, setPage] = useState({ index: 0, count: 1 });
	// The block on top, for the ribbon.
	const [topBlock, setTopBlock] = useState(0);
	// The one at the bottom. What is on the page is no secret to a search.
	const [bottomBlock, setBottomBlock] = useState(0);
	// Where the reader was before going elsewhere to look something up.
	const [cameFrom, setCameFrom] = useState<
		(Place & { sectionIndex: number }) | null
	>(null);
	const barScroll = useRef({ last: 0, turn: 0 });
	// How long the text was when it was last placed.
	const counted = useRef("");
	const pageCounts = useRef<PageCounts>({ layout: "", counts: [], rate: 0 });

	const hold = useCallback((anchor: Anchor, offset?: number) => {
		held.current = anchor;
		setTopBlock(anchor.blockIndex);
		if (scroller.current) {
			setBottomBlock(lastInView(scroller.current, offset));
		}
	}, []);

	const line = useRef<HTMLElement>(null);
	const showLine = useCallback((container: HTMLElement) => {
		const { scrollTop, scrollHeight, clientHeight } = container;
		const { sheets, firstSheet, lastSheet } = latest.current;
		const lengthOf = (from: number, to?: number) =>
			sheets.sizes.slice(from, to).reduce((sum, size) => sum + size, 0) || 1;
		const all = lengthOf(0);
		const above = firstSheet > 0 ? lengthOf(0, firstSheet) : 0;
		const here = Math.min(
			1,
			scrollTop / Math.max(1, scrollHeight - clientHeight),
		);
		const done = (above + here * lengthOf(firstSheet, lastSheet + 1)) / all;
		// On the line itself. A variable further up would have the browser look at
		// every paragraph again with each step.
		if (line.current) {
			line.current.style.transform = `scaleX(${done})`;
		}
	}, []);

	/** Counts the pages, and makes room to turn to the last one. */
	const countPages = useCallback((): number => {
		const container = scroller.current;
		const text = columns.current;
		counted.current = lengthOf(text);
		if (!container || !text || container.dataset.layout !== "pages") {
			return 1;
		}
		const style = getComputedStyle(text);
		const gap = Number.parseFloat(style.columnGap) || 0;
		const perPage = Number.parseInt(style.columnCount, 10) || 1;
		const column = (text.clientWidth - gap * (perPage - 1)) / perPage;
		const all = Math.round((text.scrollWidth + gap) / (column + gap));
		const count = Math.max(1, Math.ceil(all / perPage));
		const { sheets, firstSheet, shownId } = latest.current;
		const layout = [
			shownId,
			text.clientWidth,
			text.clientHeight,
			style.fontSize,
			style.lineHeight,
			style.fontFamily,
			text.className,
			perPage,
		].join();
		if (pageCounts.current.layout !== layout) {
			const rate = count / (sheets.sizes[firstSheet] || 1);
			pageCounts.current = { layout, counts: [], rate };
		}
		pageCounts.current.counts[firstSheet] = count;
		if (lastPage.current) {
			lastPage.current.style.left = `${count * pageWidth(container) - 1}px`;
		}
		return count;
	}, []);

	/** Puts the view at a place, without anyone having moved. */
	const placeAt = useCallback(
		({ place: wanted, isEnd, isLookup }: Jump) => {
			const container = scroller.current;
			if (!container) {
				return;
			}
			if (isLookup) {
				setAreBarsHidden(false);
			}
			const { range } = latest.current;
			const place = settled(range.shown, wanted);
			const count = countPages();
			const width = pageWidth(container);
			const offset = !isEnd
				? (anchorOffset(container, place, range) ?? 0)
				: container.dataset.layout === "pages"
					? (count - 1) * width
					: container.scrollHeight;
			isTurning.current = false;
			isTouched.current = false;
			moveTo(container, offset);
			putAt.current = offsetOf(container);
			barScroll.current = { last: putAt.current, turn: putAt.current };
			const found = findAnchor(container, putAt.current, range);
			hold(isEnd ? found : { ...found, ...place });
			setPage({ index: Math.round(putAt.current / width), count });
			showLine(container);
		},
		[countPages, hold, showLine],
	);
	/** The same, but the place may be in a part that isn't drawn yet. */
	const goWithin = useCallback(
		(jump: Jump) => {
			const { range, sheets, firstSheet, lastSheet, shownId, ...now } =
				latest.current;
			const place = jump.isEnd ? jump.place : settled(range.shown, jump.place);
			const { blockIndex } = place;
			const isInside = blockIndex >= range.from && blockIndex < range.to;
			const other =
				isInside || jump.isEnd
					? undefined
					: now.sections?.[chapterAt(now.sections, now.orderIndex, blockIndex)];
			if (other && other._id !== shownId) {
				pendingJump.current = { ...jump, place };
				setSectionId(other._id);
				return;
			}
			const sheet = sheetAt(sheets, blockIndex);
			if (sheet >= firstSheet && sheet <= lastSheet) {
				pendingJump.current = null;
				placeAt({ ...jump, place });
				return;
			}
			pendingJump.current = { ...jump, place };
			setDrawn({ id: shownId ?? "", block: blockIndex, up: 0, down: 0 });
		},
		[placeAt],
	);
	/** The same place in lines that have changed. */
	const keepPlace = useCallback(() => {
		if (held.current) {
			const { blockIndex, fraction } = held.current;
			placeAt({ place: { blockIndex, fraction } });
		}
	}, [placeAt]);

	// ── Saving it ──────────────────────────────────────────────────────────
	const isRestored = useRef(false);
	// Read aloud: where the voice is counts, not the page. Also after it, until the
	// page has caught up or was moved by hand.
	const isVoiceAhead = useRef(false);
	// The chapter this visit began in. While it is still the open one, the reader
	// follows a place that arrives from another device.
	const followedSection = useRef(startId);
	const save = () => {
		if (!isLoaded || !hasText || !held.current || activeIndex < 0) {
			return;
		}
		// On its way to another place, or the voice has the place.
		if (pendingJump.current || isVoiceAhead.current) {
			return;
		}
		// Not before the saved place was looked at.
		if (effectiveProgress === undefined) {
			return;
		}
		if (effectiveProgress && !isRestored.current) {
			return;
		}
		// A place from another device is here, but its chapter is not open yet. The
		// one on the page is old, and must not be saved as if it were new.
		if (
			effectiveProgress?.source === "remote" &&
			effectiveProgress.chapter !== activeIndex &&
			(sectionId === followedSection.current ||
				sections?.[effectiveProgress.chapter]?._id === followedSection.current)
		) {
			return;
		}
		const { blockIndex, fraction, sectionFraction } = held.current;
		void saveProgress({
			sectionIndex: orderIndex,
			blockIndex,
			blockOffset: fraction,
			sectionFraction,
			bookFraction: shareAt(orderIndex, sectionFraction),
		});
	};
	const latestSave = useRef(save);
	latestSave.current = save;
	const savedAt = useRef(0);
	const saveTimer = useRef<number | undefined>(undefined);
	/** At once if that was a while ago, and always when things are quiet again. */
	const saveSoon = useCallback(() => {
		const saveNow = () => {
			saveTimer.current = undefined;
			savedAt.current = Date.now();
			latestSave.current();
		};
		window.clearTimeout(saveTimer.current);
		if (Date.now() - savedAt.current >= 800) {
			saveNow();
		}
		saveTimer.current = window.setTimeout(saveNow, 300);
	}, []);
	useEffect(() => {
		// Only what is still waiting. The page can be older than a place that came from
		// another device since, and must not be put over it.
		const saveNow = () => {
			if (saveTimer.current !== undefined) {
				latestSave.current();
			}
		};
		const saveHidden = () => {
			if (document.visibilityState === "hidden") {
				saveNow();
			}
		};
		window.addEventListener("pagehide", saveNow);
		document.addEventListener("visibilitychange", saveHidden);
		return () => {
			window.clearTimeout(saveTimer.current);
			window.removeEventListener("pagehide", saveNow);
			document.removeEventListener("visibilitychange", saveHidden);
		};
	}, []);

	// ── Going somewhere ────────────────────────────────────────────────────
	const [found, setFound] = useState<string | null>(null);
	/** isLookup: to find something, so there is a way back. */
	const goTo = useCallback(
		(wanted: number, jump: Partial<Jump> = {}, isLookup = false) => {
			const target = sections?.[openable(sections, wanted)];
			if (!target) {
				return;
			}
			if (isLookup) {
				const from = held.current;
				// Several lookups in a row lead back to where the first one began,
				// unless someone read on in between.
				const hasRead = hasMoved.current;
				if (from) {
					setCameFrom((current) =>
						current && !hasRead
							? current
							: { sectionIndex: orderIndex, ...from },
					);
				}
			} else {
				setCameFrom(null);
			}
			setFound(null);
			if (isAsking) {
				// Reading on isn't leaving: a newer place from another device is still
				// gone to. Whoever looks something up is left there.
				followedSection.current = isLookup ? null : target._id;
			}
			const { from = 0, to = Number.POSITIVE_INFINITY } = target;
			const blockIndex = jump.isEnd ? to - 1 : from;
			const full = { place: { blockIndex, fraction: 0 }, ...jump, isLookup };
			if (target._id === sectionId && isLoaded) {
				hasMoved.current = false;
				goWithin(full);
				saveSoon();
				return;
			}
			pendingJump.current = full;
			setSectionId(target._id);
		},
		[sections, orderIndex, sectionId, isLoaded, isAsking, goWithin, saveSoon],
	);
	/** The same for a place as it is saved. */
	const goToPlace = useCallback(
		(section: number, blockIndex: number, fraction = 0, isLookup = true) =>
			goTo(
				chapterAt(sections ?? [], section, blockIndex),
				{ place: { blockIndex, fraction } },
				isLookup,
			),
		[goTo, sections],
	);
	// A new contents snapshot or sync answer changes navigation, not the
	// paragraphs. Keep their link handler stable across those updates.
	const linkTarget = useRef(goToPlace);
	useLayoutEffect(() => {
		linkTarget.current = goToPlace;
	}, [goToPlace]);
	const goToLink = useCallback(
		(section: number, blockIndex: number) =>
			linkTarget.current(section, blockIndex),
		[],
	);
	const next = nextChapter(chapters, activeIndex, 1);
	const previous = nextChapter(chapters, activeIndex, -1);
	const isFirst = previous === null;
	const isLast = next === null;

	/** In pages. From the last one on into the next chapter. */
	const showPage = useCallback(
		(index: number, behavior: ScrollBehavior = "smooth") => {
			const container = scroller.current;
			if (!container) {
				return;
			}
			const offset = index * pageWidth(container);
			putAt.current = offset;
			hasMoved.current = true;
			hold(findAnchor(container, offset, latest.current.range), offset);
			setPage((current) => ({ ...current, index }));
			const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
			isTurning.current = !isCalm && behavior === "smooth";
			moveTo(container, offset, isCalm ? "instant" : behavior);
			saveSoon();
		},
		[hold, saveSoon],
	);
	const turn = useCallback(
		(by: 1 | -1) => {
			const { range, sheets, firstSheet, lastSheet } = latest.current;
			// The next one is on its way, and this text no longer the one to turn.
			if (!isLoaded && !(range.hasStart && range.hasEnd)) {
				return;
			}
			const wanted = page.index + by;
			const count = countPages();
			setAreBarsHidden(true);
			const start = sheets.starts[by > 0 ? lastSheet + 1 : firstSheet];
			if (wanted >= count && !range.hasEnd) {
				goWithin({ place: { blockIndex: start, fraction: 0 } });
				saveSoon();
			} else if (wanted < 0 && !range.hasStart) {
				goWithin({
					place: { blockIndex: start - 1, fraction: 0 },
					isEnd: true,
				});
				saveSoon();
			} else if (wanted >= count) {
				goTo(next ?? -1);
			} else if (wanted < 0) {
				goTo(previous ?? -1, { isEnd: true });
			} else {
				setPage((current) => ({ ...current, count }));
				showPage(wanted);
			}
		},
		[
			page.index,
			next,
			previous,
			isLoaded,
			goTo,
			goWithin,
			saveSoon,
			showPage,
			countPages,
		],
	);
	/** Draws more of a very long chapter before someone gets to the edge of it. */
	const grow = useCallback(() => {
		const container = scroller.current;
		const { range, drawn } = latest.current;
		if (
			!container ||
			container.dataset.layout === "pages" ||
			pendingJump.current ||
			(range.hasStart && range.hasEnd)
		) {
			return;
		}
		const { scrollTop, scrollHeight, clientHeight } = container;
		const room = clientHeight * 4;
		const isBelow =
			!range.hasEnd && scrollHeight - scrollTop - clientHeight < room;
		const isAbove = !range.hasStart && scrollTop < room;
		if (!isBelow && !isAbove) {
			return;
		}
		// What is in view stays there. Some browsers see to that, too, and twice
		// would be too much.
		const pin = container.querySelector("[data-chunk-index]");
		const top = pin?.getBoundingClientRect().top ?? 0;
		container.style.overflowAnchor = "none";
		flushSync(() =>
			setDrawn({
				...drawn,
				down: drawn.down + (isBelow ? 1 : 0),
				up: drawn.up + (isBelow ? 0 : 1),
			}),
		);
		const by = (pin?.getBoundingClientRect().top ?? 0) - top;
		if (by !== 0) {
			container.scrollTop += by;
			const moved = container.scrollTop - scrollTop;
			putAt.current += moved;
			barScroll.current.last += moved;
			barScroll.current.turn += moved;
		}
		container.style.overflowAnchor = "";
		counted.current = lengthOf(columns.current);
		showLine(container);
	}, [showLine]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: after each piece the next, while there is little left
	useEffect(() => {
		if (isPaged || (hasStart && hasEnd)) {
			return;
		}
		const timer = window.setTimeout(grow, 80);
		return () => window.clearTimeout(timer);
	}, [isPaged, text, drawn, hasStart, hasEnd, grow]);

	// Opens at the saved chapter, or at the first.
	useEffect(() => {
		if (!sections?.length || effectiveProgress === undefined) {
			return;
		}
		const saved =
			!isRestored.current && effectiveProgress
				? sections[effectiveProgress.chapter]
				: undefined;
		isRestored.current = true;
		const target =
			saved?._id ?? sectionId ?? sections[openable(sections, 0)]._id;
		if (target !== sectionId) {
			followedSection.current = target;
			setSectionId(target);
		}
	}, [sections, sectionId, effectiveProgress]);

	// Another device is further. A tab may wake up hours later, so this has no time
	// limit. Whoever went to another chapter here on purpose is left there.
	useEffect(() => {
		if (
			!isRestored.current ||
			effectiveProgress?.source !== "remote" ||
			!sectionId ||
			sectionId !== followedSection.current
		) {
			return;
		}
		const target = sections?.[effectiveProgress.chapter];
		if (target && target._id !== sectionId) {
			// Someone may be on the way to the next chapter's start.
			pendingJump.current = null;
			followedSection.current = target._id;
			setSectionId(target._id);
		}
	}, [sections, effectiveProgress, sectionId]);

	// Finds the place in a chapter when its text is there, once.
	const placedSection = useRef<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: also when the text is another, or more of it is drawn
	useLayoutEffect(() => {
		if (!isScrollerThere || !sectionId || !isLoaded || !hasText) {
			return;
		}
		const jump = pendingJump.current;
		if (jump) {
			placedSection.current = sectionId;
			hasMoved.current = false;
			goWithin(jump);
			return;
		}
		if (placedSection.current === sectionId) {
			return;
		}
		if (effectiveProgress === undefined) {
			return;
		}
		placedSection.current = sectionId;
		hasMoved.current = false;
		goWithin({
			place:
				effectiveProgress?.chapter === activeIndex
					? {
							blockIndex: effectiveProgress.blockIndex,
							fraction: effectiveProgress.blockOffset,
							sectionFraction: effectiveProgress.sectionFraction,
						}
					: { blockIndex: from, fraction: 0 },
		});
	}, [
		isScrollerThere,
		sectionId,
		isLoaded,
		hasText,
		text,
		around,
		effectiveProgress,
		activeIndex,
		goWithin,
	]);

	// The server's first answer. A newer place in this same chapter is gone to, too.
	const isSettled = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, by what is true when the answer is there
	useEffect(() => {
		if (!hasAnswer || isSettled.current) {
			return;
		}
		isSettled.current = true;
		if (
			effectiveProgress?.source === "remote" &&
			effectiveProgress.chapter === activeIndex &&
			sectionId === followedSection.current
		) {
			if (placedSection.current !== sectionId) {
				// Its text isn't there yet. Then this place, not the chapter's start.
				pendingJump.current = null;
				return;
			}
			hasMoved.current = false;
			goWithin({
				place: {
					blockIndex: effectiveProgress.blockIndex,
					fraction: effectiveProgress.blockOffset,
					sectionFraction: effectiveProgress.sectionFraction,
				},
			});
		}
	}, [hasAnswer]);

	// Also without a scroll, or a chapter that was only opened would be forgotten.
	// biome-ignore lint/correctness/useExhaustiveDependencies: also when another part of it is drawn
	useEffect(() => {
		// The opening page is provisional while the server checks the place.
		// Scrolling and going to another chapter still save immediately.
		if (isAsking && sectionId === startId) return;
		if (isLoaded && hasText && placedSection.current === sectionId) {
			latestSave.current();
		}
	}, [
		isScrollerThere,
		isLoaded,
		hasText,
		sectionId,
		around,
		isAsking,
		startId,
	]);

	// New lines, the same place.
	// biome-ignore lint/correctness/useExhaustiveDependencies: these change the lines
	useLayoutEffect(() => {
		if (placedSection.current) {
			keepPlace();
		}
	}, [
		fontSize,
		lineHeight,
		contentWidth,
		fontFamily,
		paragraphs,
		isPaged,
		isSpread,
		keepPlace,
	]);

	// The pictures get their room a moment after the text.
	// biome-ignore lint/correctness/useExhaustiveDependencies: when they come
	useLayoutEffect(() => {
		if (placedSection.current && (isPaged || !hasMoved.current)) {
			keepPlace();
		}
	}, [images]);

	// The book was read again, by a newer version of what reads it. Its text can be
	// in other pieces now, or in the next chapter of the list.
	const readBy = localBook?.parserVersion;
	const wasReadBy = useRef(readBy);
	const openSection = useRef(sectionId);
	openSection.current = sectionId;
	useEffect(() => {
		const isNew = Boolean(wasReadBy.current && readBy);
		const isOther = wasReadBy.current !== readBy;
		wasReadBy.current = readBy;
		if (!isNew || !isOther || !openSection.current) {
			return;
		}
		let isGone = false;
		void (async () => {
			// Someone may go on to another chapter meanwhile. Then once more for that.
			while (!isGone && openSection.current) {
				const key = openSection.current;
				const { text, goal } = latest.current;
				const placed = () =>
					placedSection.current === key && !pendingJump.current
						? held.current
						: null;
				// Where a jump or a saved place leads, when that isn't on the page yet.
				const open = placed() ? text?.chapter : goal;
				if (!open) {
					return;
				}
				const block = () =>
					(placed() ?? pendingJump.current?.place)?.blockIndex ??
					open.from ??
					0;
				const chapters = await chaptersOf(bookId);
				const next = await getLocalBlocks(bookId, open.orderIndex);
				const index = chapterAt(chapters, open.orderIndex, block());
				const found = chapters[index];
				if (isGone || !found) {
					return;
				}
				// An entry that is only a name now, for the text of another one.
				const blocks =
					found.orderIndex === open.orderIndex
						? next
						: await getLocalBlocks(bookId, found.orderIndex);
				if (!blocks) {
					return;
				}
				if (openSection.current !== key) {
					continue;
				}
				const chapter = withKey(bookId, found);
				const place = placed();
				if (place) {
					pendingJump.current = { place };
				}
				if (followedSection.current === key) {
					followedSection.current = chapter._id;
				}
				setDrawn({ id: chapter._id, block: block(), up: 0, down: 0 });
				setText({ chapter, blocks: blocks as BlockPayload[] });
				setSectionId(chapter._id);
				return;
			}
		})();
		return () => {
			isGone = true;
		};
	}, [readBy, bookId]);

	// A typeface that arrives late changes them, too. Safari doesn't say when, so
	// this looks for itself.
	// biome-ignore lint/correctness/useExhaustiveDependencies: from the start again for each text and typeface
	useEffect(() => {
		const text = columns.current;
		if (!text || !isLoaded || !hasText) {
			return;
		}
		let looks = 0;
		const timer = window.setInterval(() => {
			if (
				lengthOf(text) !== counted.current &&
				(isPaged || !hasMoved.current)
			) {
				keepPlace();
			}
			looks++;
			if (looks === 25) {
				window.clearInterval(timer);
			}
		}, 160);
		return () => window.clearInterval(timer);
	}, [
		isScrollerThere,
		isLoaded,
		hasText,
		sectionId,
		fontFamily,
		isPaged,
		keepPlace,
	]);

	// So do a window of another size and a picture that comes late.
	useEffect(() => {
		const container = scroller.current;
		if (!container || !isScrollerThere) {
			return;
		}
		let size = "";
		const watcher = new ResizeObserver(() => {
			const room = container.parentElement?.clientWidth ?? 0;
			setHasSpreadRoom(room >= SPREAD_WIDTH);
			const { clientWidth, clientHeight } = container;
			const isPages = container.dataset.layout === "pages";
			// A phone's address bar comes and goes. That moves nothing when scrolling.
			const next = isPages
				? `${clientWidth} ${clientHeight}`
				: `${clientWidth}`;
			if (size && size !== next) {
				keepPlace();
			}
			size = next;
		});
		watcher.observe(container);
		if (container.parentElement) {
			watcher.observe(container.parentElement);
		}
		const settle = () => {
			if (container.dataset.layout === "pages" || !hasMoved.current) {
				keepPlace();
			}
		};
		const onLoad = (event: Event) => {
			if (event.target instanceof HTMLImageElement) {
				settle();
			}
		};
		container.addEventListener("load", onLoad, true);
		return () => {
			watcher.disconnect();
			container.removeEventListener("load", onLoad, true);
		};
	}, [isScrollerThere, keepPlace]);

	// ── Scrolling, tapping, swiping ────────────────────────────────────────
	const swipe = useRef<{ x: number; from: number; isOn: boolean } | null>(null);
	useLayoutEffect(() => {
		const container = scroller.current;
		if (!container || !isScrollerThere) {
			return;
		}
		let timer: number | undefined;
		const onScroll = () => {
			const offset = offsetOf(container);
			if (container.dataset.layout === "pages") {
				// A page that turns, or the browser showing something it was asked to
				// find. That may end between two pages.
				if (Math.abs(offset - putAt.current) <= 1) {
					isTurning.current = false;
				}
				window.clearTimeout(timer);
				timer = window.setTimeout(() => {
					const now = offsetOf(container);
					if (swipe.current?.isOn || Math.abs(now - putAt.current) <= 1) {
						return;
					}
					if (isTurning.current) {
						// A busy phone let it stand still. It goes where it was going.
						isTurning.current = false;
						moveTo(container, putAt.current);
					} else {
						showPage(Math.round(now / pageWidth(container)), "instant");
					}
				}, 140);
				return;
			}
			// At the top there are no lines above us to shift the view.
			// A jump from there (including Find) counts even as fonts load.
			if (
				putAt.current > 0 &&
				!isTouched.current &&
				!hasMoved.current &&
				lengthOf(columns.current) !== counted.current
			) {
				// Nobody scrolled. The lines have changed, as when the typeface comes, and
				// the browser moved along with them.
				keepPlace();
				return;
			}
			showLine(container);
			if (Math.abs(offset - putAt.current) > 2) {
				hasMoved.current = true;
				putAt.current = offset;
				hold(findAnchor(container, offset, latest.current.range));
			}
			const bars = barScroll.current;
			if (offset < 48) {
				setAreBarsHidden(false);
				bars.turn = offset;
			} else if (!isTouched.current) {
				bars.turn = offset;
			} else if (offset > bars.last) {
				bars.turn = Math.min(bars.turn, bars.last);
				if (offset - bars.turn >= BAR_SCROLL) {
					setAreBarsHidden(true);
					bars.turn = offset;
				}
			} else if (offset < bars.last) {
				bars.turn = Math.max(bars.turn, bars.last);
				// On a phone a tap brings them back. Scrolling up is often rereading.
				if (!isPhone && bars.turn - offset >= BAR_SCROLL) {
					setAreBarsHidden(false);
				}
				if (isPhone || bars.turn - offset >= BAR_SCROLL) {
					bars.turn = offset;
				}
			}
			bars.last = offset;
			saveSoon();
			// At once when there is hardly any left, or else when it is quiet. Last,
			// because it moves the view.
			const below = container.scrollHeight - offset - container.clientHeight;
			window.clearTimeout(timer);
			if (Math.min(offset, below) < container.clientHeight) {
				grow();
			} else {
				timer = window.setTimeout(grow, 120);
			}
		};
		container.addEventListener("scroll", onScroll, { passive: true });
		const onTouched = () => {
			isTouched.current = true;
		};
		const inputs = ["wheel", "touchmove", "pointerdown", "keydown"];
		for (const input of inputs) {
			window.addEventListener(input, onTouched, { passive: true });
		}
		return () => {
			window.clearTimeout(timer);
			container.removeEventListener("scroll", onScroll);
			for (const input of inputs) {
				window.removeEventListener(input, onTouched);
			}
		};
	}, [
		isScrollerThere,
		isPhone,
		hold,
		keepPlace,
		saveSoon,
		showLine,
		showPage,
		grow,
	]);

	useEffect(() => {
		const container = scroller.current;
		if (!container || !isScrollerThere || !isPaged) {
			return;
		}
		const onStart = (event: TouchEvent) => {
			const [touch] = event.touches;
			swipe.current =
				event.touches.length === 1
					? { x: touch.clientX, from: container.scrollLeft, isOn: false }
					: null;
		};
		const onMove = (event: TouchEvent) => {
			const now = swipe.current;
			if (!now || event.touches.length > 1 || getSelection()?.toString()) {
				return;
			}
			const by = event.touches[0].clientX - now.x;
			now.isOn ||= Math.abs(by) > 8;
			if (now.isOn) {
				container.scrollTo({ left: now.from - by, behavior: "instant" });
			}
		};
		const onEnd = (event: TouchEvent) => {
			const now = swipe.current;
			swipe.current = null;
			if (!now?.isOn) {
				// A finger may have stopped a page on its way.
				if (Math.abs(container.scrollLeft - putAt.current) > 1) {
					isTurning.current = true;
					moveTo(container, putAt.current, "smooth");
				}
				return;
			}
			const by = event.changedTouches[0].clientX - now.x;
			if (Math.abs(by) > 40) {
				turn(by < 0 ? 1 : -1);
			} else {
				showPage(Math.round(putAt.current / pageWidth(container)));
			}
		};
		container.addEventListener("touchstart", onStart, { passive: true });
		container.addEventListener("touchmove", onMove, { passive: true });
		container.addEventListener("touchend", onEnd, { passive: true });
		container.addEventListener("touchcancel", onEnd, { passive: true });
		return () => {
			container.removeEventListener("touchstart", onStart);
			container.removeEventListener("touchmove", onMove);
			container.removeEventListener("touchend", onEnd);
			container.removeEventListener("touchcancel", onEnd);
		};
	}, [isScrollerThere, isPaged, turn, showPage]);

	// A clean tap, not the end of a scroll, a long press or a selection. In the
	// middle it shows or hides the bars. At the sides it turns a page.
	const press = useRef<{
		x: number;
		y: number;
		at: number;
		offset: number;
	} | null>(null);
	const latestMarks = useRef<Mark[]>([]);
	const latestTap = useRef<{
		tapped: Tapped | null;
		setTapped: (tapped: Tapped | null) => void;
	} | null>(null);
	/** Whether a highlight was meant, or the bar of one closed. */
	const tapHighlight = (event: React.MouseEvent) => {
		const { clientX: x, clientY: y } = event;
		if (
			getSelection()?.toString() ||
			(event.target as HTMLElement).closest("a, button")
		) {
			latestTap.current?.setTapped(null);
			return false;
		}
		const found = markAt(latestMarks.current, x, y);
		const wasOpen = Boolean(latestTap.current?.tapped);
		latestTap.current?.setTapped(
			found?.highlight
				? {
						clientKey: found.highlight.clientKey,
						top: found.top,
						bottom: found.bottom,
						middle: x,
					}
				: null,
		);
		return Boolean(found) || wasOpen;
	};
	const onPointerDown = (event: React.PointerEvent) => {
		press.current =
			event.pointerType === "touch" && scroller.current
				? {
						x: event.clientX,
						y: event.clientY,
						at: event.timeStamp,
						offset: offsetOf(scroller.current),
					}
				: null;
	};
	// On the click, not when the finger lifts: the click comes after that, and
	// would land on a bar that has just appeared.
	const onClick = (event: React.MouseEvent) => {
		const from = press.current;
		press.current = null;
		if (
			(!from || event.timeStamp - from.at <= 400) &&
			(!from ||
				Math.hypot(event.clientX - from.x, event.clientY - from.y) <= 12) &&
			tapHighlight(event)
		) {
			return;
		}
		if (
			!from ||
			!scroller.current ||
			event.timeStamp - from.at > 400 ||
			// Not in pages: the last one may still be on its way, and someone who
			// taps quickly means every tap.
			(!isPaged && Math.abs(offsetOf(scroller.current) - from.offset) > 6) ||
			Math.hypot(event.clientX - from.x, event.clientY - from.y) > 12 ||
			(event.target as HTMLElement).closest("a, button") ||
			getSelection()?.toString()
		) {
			return;
		}
		const box = event.currentTarget.getBoundingClientRect();
		const across = (event.clientX - box.left) / box.width;
		const down = (event.clientY - box.top) / box.height;
		if (across >= 0.3 && across <= 0.7) {
			if (isPaged || (down >= 0.2 && down <= 0.8)) {
				setAreBarsHidden((areHidden) => !areHidden);
			}
		} else if (isPaged) {
			turn(across > 0.5 ? 1 : -1);
		}
	};

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const target = event.target as HTMLElement;
			if (event.key === "Escape") {
				setPanel(null);
				setIsLookOpen(false);
				setCorrecting(null);
				setNoting(null);
				setIsVoiceOpen(false);
				latestTap.current?.setTapped(null);
				return;
			}
			if (
				// A book behind an open sheet stays where it is.
				sheetOpen.current ||
				target.closest("input, textarea, select") ||
				event.ctrlKey ||
				event.metaKey ||
				event.altKey
			) {
				return;
			}
			const isForward = ["ArrowRight", "PageDown"].includes(event.key);
			const isBack = ["ArrowLeft", "PageUp"].includes(event.key);
			const isSpace = event.key === " " && !target.closest("button, a");
			const { range } = latest.current;
			// The browser goes to the end of what is drawn.
			if (
				(event.key === "Home" && !range.hasStart) ||
				(event.key === "End" && !range.hasEnd)
			) {
				event.preventDefault();
				if (!isLoaded) {
					return;
				}
				const isEnd = event.key === "End";
				const blockIndex = isEnd ? range.to - 1 : range.from;
				goWithin({ place: { blockIndex, fraction: 0 }, isEnd });
				saveSoon();
			} else if (isPaged) {
				if (isForward || isBack || isSpace) {
					event.preventDefault();
					turn(isForward || (isSpace && !event.shiftKey) ? 1 : -1);
				} else if (event.key === "Home" || event.key === "End") {
					event.preventDefault();
					showPage(event.key === "Home" ? 0 : page.count - 1);
				}
			} else if (event.key.startsWith("Arrow") && (isForward || isBack)) {
				event.preventDefault();
				goTo((isForward ? next : previous) ?? -1);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [
		isPaged,
		turn,
		showPage,
		page.count,
		isLoaded,
		goTo,
		goWithin,
		saveSoon,
		next,
		previous,
	]);

	// ── Search ─────────────────────────────────────────────────────────────
	const [query, setQuery] = useState("");
	// Going back to an old chapter doesn't hide what comes after it.
	const here = { sectionIndex: orderIndex, blockIndex: bottomBlock };
	const furthest =
		cameFrom &&
		(cameFrom.sectionIndex > orderIndex ||
			(cameFrom.sectionIndex === orderIndex &&
				chapterAt(chapters ?? [], orderIndex, cameFrom.blockIndex) >
					activeIndex))
			? cameFrom
			: here;
	const { hits, isSearching } = useBookSearch({
		bookId,
		chapters,
		cleaner,
		isOpen: panel === "search",
		query,
		place: furthest,
	});
	const goToMatch = (match: SearchMatch) => {
		goToPlace(match.sectionIndex, match.blockIndex);
		setFound(query);
		if (isPhone) {
			setPanel(null);
		}
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: marks the text of the chapter that is on the page
	useEffect(() => {
		markText(scroller.current, isLoaded ? found : null);
		return () => markText(null, null);
	}, [found, isLoaded, text, firstSheet, lastSheet, isScrollerThere]);

	// ── Bookmarks ──────────────────────────────────────────────────────────
	const { bookmarks, createBookmark, renameBookmark, deleteBookmark } =
		useBookmarkSync({ bookId, canQuery, text: openedText });
	const [isBookmarkBusy, setIsBookmarkBusy] = useState(false);
	const [notice, setNotice] = useState<{
		id: number;
		message: string;
		isError: boolean;
	} | null>(null);
	useEffect(() => {
		if (!notice) {
			return;
		}
		const timer = window.setTimeout(() => setNotice(null), 2200);
		return () => window.clearTimeout(timer);
	}, [notice]);
	/** Does it, says how it went, and answers whether it worked. */
	const withBookmark = async (
		action: () => Promise<unknown>,
		done: string,
		failed: string,
	) => {
		if (isBookmarkBusy) {
			return false;
		}
		setIsBookmarkBusy(true);
		try {
			const isDone = Boolean(await action());
			setNotice({
				id: Date.now(),
				message: isDone ? done : failed,
				isError: !isDone,
			});
			return isDone;
		} finally {
			setIsBookmarkBusy(false);
		}
	};
	const marksHere =
		bookmarks?.filter(
			(bookmark) =>
				bookmark.sectionIndex === orderIndex &&
				bookmark.blockIndex === topBlock,
		) ?? [];
	const isMarked = marksHere.length > 0;
	const removeBookmarks = (list: LocalBookmark[]) =>
		withBookmark(
			async () =>
				(
					await Promise.all(list.map((mark) => deleteBookmark(mark.clientKey)))
				).every(Boolean),
			"Bookmark removed",
			"Could not remove the bookmark",
		);
	const toggleBookmark = () => {
		const anchor = held.current;
		if (isMarked) {
			void removeBookmarks(marksHere);
		} else if (anchor && activeIndex >= 0) {
			void withBookmark(
				() =>
					createBookmark({
						sectionIndex: orderIndex,
						blockIndex: anchor.blockIndex,
						offset: anchor.fraction,
					}),
				"Bookmark added",
				"Could not add the bookmark",
			);
		}
	};

	// ── Highlights ─────────────────────────────────────────────────────────
	const {
		highlights: allHighlights,
		addHighlight,
		changeHighlight,
	} = useHighlights({ bookId, canQuery, text: openedText });
	const highlights = useMemo(
		() => allHighlights?.filter((one) => !one.deletedAt).sort(inOrder),
		[allHighlights],
	);
	const shownSection = text?.chapter.orderIndex;
	const highlightsHere = useMemo(
		() => highlights?.filter((one) => one.sectionIndex === shownSection),
		[highlights, shownSection],
	);
	const marks = useMarks({
		container: scroller,
		highlights: highlightsHere,
		blocks: ownBlocks,
		cleaner,
		drawn: `${shownId} ${firstSheet} ${lastSheet} ${isScrollerThere}`,
	});
	latestMarks.current = marks;
	// The one that was tapped, and where it is on the screen.
	const [tapped, setTapped] = useState<Tapped | null>(null);
	latestTap.current = { tapped, setTapped };
	const tappedOne = highlights?.find(
		(one) => one.clientKey === tapped?.clientKey,
	);
	useEffect(() => {
		const view = scroller.current;
		if (!tapped || !view) {
			return;
		}
		const from = offsetOf(view);
		// Not by the rest of a scroll that the tap has stopped.
		const close = () => {
			if (Math.abs(offsetOf(view) - from) > BAR_SCROLL) {
				setTapped(null);
			}
		};
		view.addEventListener("scroll", close);
		return () => view.removeEventListener("scroll", close);
	}, [tapped]);
	const keepColor = (color: HighlightColor) => {
		try {
			localStorage.setItem(COLOR_KEY, color);
		} catch {
			// Then the next note begins with the first color.
		}
	};
	const lastColor = (): HighlightColor => {
		try {
			const color = localStorage.getItem(COLOR_KEY);
			return COLORS.find((one) => one === color) ?? COLORS[0];
		} catch {
			return COLORS[0];
		}
	};
	const isSamePlace = (one: Marked, other: Marked) =>
		one.sectionIndex === other.sectionIndex &&
		one.fromBlock === other.fromBlock &&
		one.fromOffset === other.fromOffset &&
		one.toBlock === other.toBlock &&
		one.toOffset === other.toOffset;
	const sayMark = (message: string, isError = false) =>
		setNotice({ id: Date.now(), message, isError });
	/** New, or changed if these words are marked already. */
	const mark = async ({ clientKey, ...marked }: Noting) => {
		keepColor(marked.color);
		if (marked.text.length > LONGEST_HIGHLIGHT) {
			sayMark("That is too much for one highlight", true);
			return;
		}
		const known = clientKey
			? highlights?.find((one) => one.clientKey === clientKey)
			: highlights?.find((one) => isSamePlace(one, marked));
		const { color, note } = marked;
		try {
			const isThere =
				known &&
				(await changeHighlight(known.clientKey, {
					color,
					note,
					...(note === known.note ? {} : { isNoteNew: true }),
				}));
			// Also one that another device has removed while its note was written.
			if (!isThere) {
				await addHighlight({ ...marked, bookId });
			}
		} catch {
			sayMark("Could not save the highlight", true);
		}
	};
	const removeHighlight = (clientKey: string) =>
		changeHighlight(clientKey, "delete").then(
			() => sayMark("Highlight removed"),
			() => sayMark("Could not remove the highlight", true),
		);
	const openHighlight = async (highlight: LocalHighlight) => {
		const { sectionIndex } = highlight;
		const own = ((await getLocalBlocks(bookId, sectionIndex)) ??
			[]) as BlockPayload[];
		const { fromBlock, fromOffset } =
			findHighlight(own, highlight) ?? highlight;
		const { length } = blockToText(own[fromBlock] ?? { kind: "paragraph" });
		goToPlace(sectionIndex, fromBlock, clamp01(fromOffset / (length || 1)));
		if (isPhone) {
			setPanel(null);
		}
	};
	const writeNote = (noting: Noting) => {
		setTapped(null);
		setPanel(null);
		setIsLookOpen(false);
		setNoting(noting);
	};

	// ── Reading aloud ──────────────────────────────────────────────────────
	const listening = useNarrator({
		bookId,
		bookTitle,
		bookLanguage: remoteBook?.language ?? localBook?.language,
		chapters,
		cleaner,
		onPlace: ({
			sectionIndex,
			blockIndex,
			fraction,
			sectionFraction,
		}: SpokenPlace) =>
			void saveProgress({
				sectionIndex,
				blockIndex,
				blockOffset: fraction,
				sectionFraction,
				bookFraction: shareAt(sectionIndex, sectionFraction),
			}),
	});
	const { narrator, isOn: isReadAloud, isSpeaking, place: spoken } = listening;
	// What was said last, also after the end.
	const last = useRef(spoken);
	last.current = spoken ?? last.current;
	// The last of it that the page was moved for, or that someone left behind.
	const shownCount = useRef(0);
	const isBehind = () => (last.current?.count ?? 0) !== shownCount.current;
	isVoiceAhead.current = isSpeaking || isBehind();
	const catchUp = () => {
		shownCount.current = last.current?.count ?? 0;
		isVoiceAhead.current = false;
	};
	// The page goes along until someone moves it, and again when they are back.
	const [isAway, setIsAway] = useState(false);
	const moving = useRef<number | undefined>(undefined);
	const isOnPage = (box: DOMRect | undefined) => {
		const room = scroller.current?.getBoundingClientRect();
		return Boolean(
			box &&
				room &&
				box.bottom > room.top + 40 &&
				box.top < room.bottom - 40 &&
				// The pages beside this one are only cut off.
				box.right > room.left &&
				box.left < room.right,
		);
	};
	const canReadAloud =
		listening.canSpeak &&
		hasText &&
		isLoaded &&
		// Not before the saved place was looked at.
		!isAsking &&
		effectiveProgress !== undefined;
	const readAloudFrom = (blockIndex: number, offset: number) => {
		setIsAway(false);
		// The page is where it should be. What was said before is somewhere else.
		last.current = null;
		catchUp();
		void narrator.start(activeIndex, { blockIndex, offset });
	};
	const readAloudHere = () => {
		if (last.current && isSpokenSeen.current()) {
			const { block, from } = last.current.saying;
			readAloudFrom(block, from);
			return;
		}
		const { blockIndex = from, fraction = 0 } = held.current ?? {};
		const { length } = blockToText(blocks[blockIndex] ?? { kind: "paragraph" });
		readAloudFrom(blockIndex, Math.floor(fraction * length));
	};
	/** By hand. What is on the page then is the place. */
	const stopReadingAloud = () => {
		narrator.stop();
		catchUp();
	};
	// The player takes some lines from a page.
	// biome-ignore lint/correctness/useExhaustiveDependencies: when it comes and goes
	useLayoutEffect(() => {
		if (placedSection.current && isPaged) {
			keepPlace();
		}
	}, [isReadAloud]);
	/** What was said last, if it is drawn. */
	const spokenRange = () => {
		const { chapter, saying } = last.current ?? {};
		const element =
			saying &&
			sections?.[chapter?.index ?? -1]?._id === shownId &&
			scroller.current &&
			blockAt(scroller.current, saying.block);
		if (!element) {
			return null;
		}
		const range =
			saying.to > 0 ? rangeIn(element, saying.from, saying.to) : null;
		if (range) {
			return range;
		}
		const whole = document.createRange();
		whole.selectNodeContents(element);
		return whole;
	};
	const isSpokenSeen = useRef<() => boolean>(() => false);
	isSpokenSeen.current = () => isOnPage(spokenRange()?.getClientRects()[0]);
	const goAlong = () => {
		const view = scroller.current;
		if (!last.current || !view || document.visibilityState !== "visible") {
			return;
		}
		const { chapter, saying } = last.current;
		const place = { blockIndex: saying.block, fraction: 0 };
		if (sections?.[chapter.index]?._id !== shownId) {
			// Again when it is there.
			goTo(chapter.index, { place });
			return;
		}
		const box = spokenRange()?.getClientRects()[0];
		const room = view.getBoundingClientRect();
		if (!box) {
			// The chapter's name, or in a part that isn't drawn.
			if (saying.to > 0 || saying.isWhole || saying.block !== from) {
				goWithin({ place });
			}
		} else if (isPaged) {
			const width = pageWidth(view);
			const index = Math.floor((offsetOf(view) + box.left - room.left) / width);
			if (index !== Math.round(putAt.current / width)) {
				showPage(index);
			}
		} else if (
			box.top < room.top + 70 ||
			box.bottom > room.top + room.height * 0.72
		) {
			const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
			view.scrollBy({
				top: box.top - room.top - room.height * 0.26,
				behavior: isCalm ? "instant" : "smooth",
			});
		}
		catchUp();
		isVoiceAhead.current = isSpeaking;
	};
	/** Unless it is paused and the page has been there. */
	const follow = () => {
		if (!isAway && !moving.current && (isSpeaking || isBehind())) {
			goAlong();
		}
	};
	const latestFollow = useRef(follow);
	latestFollow.current = follow;
	// biome-ignore lint/correctness/useExhaustiveDependencies: with each sentence, and once the chapter is there
	useEffect(() => {
		if (!isLoaded) {
			return;
		}
		if (isAway && isSpeaking && !moving.current && isSpokenSeen.current()) {
			// The voice caught up with the page.
			setIsAway(false);
		} else {
			latestFollow.current();
		}
	}, [spoken, isAway, isLoaded, isSpeaking]);
	// With the screen off the page stood still. Also if the book ended meanwhile.
	useEffect(() => {
		const onSeen = () => latestFollow.current();
		document.addEventListener("visibilitychange", onSeen);
		return () => document.removeEventListener("visibilitychange", onSeen);
	}, []);
	const latestMoved = useRef(() => {});
	latestMoved.current = () => {
		setIsAway(!isSpokenSeen.current());
		if (!isSpeaking) {
			// From now on the page is the place again.
			catchUp();
			saveSoon();
		}
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: when it begins and ends
	useEffect(() => {
		if (!isReadAloud) {
			setIsVoiceOpen(false);
			if (isAway) {
				// The book ended while someone was elsewhere. There they are.
				setIsAway(false);
				catchUp();
			}
			return;
		}
		const where = () =>
			`${latest.current.shownId} ${scroller.current?.scrollTop} ${putAt.current}`;
		let before = "";
		let isDragged = false;
		const onMoved = (event: Event) => {
			if (event.type === "mousedown") {
				// Nothing is under the pointer: that is the scrollbar.
				isDragged = event.target === scroller.current;
			}
			if (event.type === "scroll" && !isDragged) {
				return;
			}
			// Not closest(): a button's old icon is gone from the page by now. The
			// arrow keys still turn pages from there.
			const isPlayer = event
				.composedPath()
				.some(
					(one) =>
						one instanceof Element && one.matches(".reader-player, .is-voice"),
				);
			if (isPlayer && event.type !== "keydown") {
				return;
			}
			before = moving.current ? before : where();
			window.clearTimeout(moving.current);
			moving.current = window.setTimeout(() => {
				moving.current = undefined;
				if (where() !== before) {
					latestMoved.current();
				}
			}, 500);
		};
		// A scrollbar doesn't always tell when it is let go.
		const onLetGo = (event: MouseEvent) => {
			if (event.buttons === 0) {
				isDragged = false;
			}
		};
		const moves = [
			"wheel",
			"touchmove",
			"keydown",
			"click",
			"change",
			"mousedown",
			"scroll",
		];
		// Scrolling is only told on the way down.
		const options = { passive: true, capture: true };
		for (const move of moves) {
			window.addEventListener(move, onMoved, options);
		}
		window.addEventListener("mouseup", onLetGo);
		window.addEventListener("mousemove", onLetGo);
		return () => {
			window.clearTimeout(moving.current);
			moving.current = undefined;
			for (const move of moves) {
				window.removeEventListener(move, onMoved, options);
			}
			window.removeEventListener("mouseup", onLetGo);
			window.removeEventListener("mousemove", onLetGo);
		};
	}, [isReadAloud]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: paints what is drawn by now
	useEffect(() => {
		if (!("highlights" in CSS) || !isReadAloud) {
			return;
		}
		// Not for a chapter's name, which has no place in the text.
		const isMarked = spoken && (spoken.saying.to > 0 || spoken.saying.isWhole);
		const range = isMarked ? spokenRange() : null;
		if (range) {
			const painted = new Highlight(range);
			// Under a highlight, which has a color of its own.
			painted.priority = -1;
			CSS.highlights.set("reader-spoken", painted);
		}
		return () => void CSS.highlights.delete("reader-spoken");
	}, [spoken, isReadAloud, shownId, text, firstSheet, lastSheet]);

	// So that the space bar and the arrow keys scroll it, without a click first.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the player's buttons are gone
	useEffect(() => {
		if (isScrollerThere && !panel && !hasSheet && !isLookOpen) {
			scroller.current?.focus({ preventScroll: true });
		}
	}, [isScrollerThere, panel, hasSheet, isReadAloud]);

	// ── Selected words ─────────────────────────────────────────────────────
	const { selected, clear: clearSelection } = useSelection(scroller);
	const canMark = Boolean(
		selected &&
			selected.text.length <= LONGEST_HIGHLIGHT &&
			selected.blocks.length > 0 &&
			// Not in a table or below a picture.
			selected.blocks.every(({ block }) => ownBlocks[block]?.inlines),
	);
	const canCorrect = Boolean(
		selected && selected.text.length <= 300 && selected.blocks.length <= 1,
	);
	/** The selected words as a highlight, the one they have already if there is one. */
	const markSelected = (color?: HighlightColor): Noting | undefined => {
		const place = selected && placeOf(ownBlocks, cleaner, selected.blocks);
		clearSelection();
		if (!place || shownSection === undefined) {
			return undefined;
		}
		const marked = {
			...place,
			sectionIndex: shownSection,
			color: color ?? lastColor(),
		};
		const known = highlights?.find((one) => isSamePlace(one, marked));
		return known ? { ...known, color: color ?? known.color } : marked;
	};
	// Then the bar is that of the selected words.
	const hasSelected = Boolean(selected);
	useEffect(() => {
		if (hasSelected) {
			setTapped(null);
		}
	}, [hasSelected]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: in another chapter it belongs to nothing
	useEffect(() => setTapped(null), [shownId]);
	/** Corrects the words that are selected, as they are in the book itself. */
	const correctSelected = ({
		text: words,
		blocks: picked,
		isWhole,
	}: Selected) => {
		const [one] = picked;
		// The name at the top of the chapter is none of its blocks.
		const title = ownChapters?.[shownIndex]?.title ?? "";
		const inTitle = one ? -1 : (shownTitle ?? "").indexOf(words);
		const own =
			(one
				? ownBlocks[one.block] && ownWords(ownBlocks[one.block], cleaner, one)
				: inTitle >= 0 &&
					ownWords(
						{ kind: "heading", inlines: [{ kind: "text", text: title }] },
						cleaner,
						{
							from: inTitle,
							to: inTitle + words.length,
						},
					)) || undefined;
		// A table's cells are not looked at one by one.
		const find = own?.text.trim() || words;
		const known = ownRules.find((rule) => !rule.isLine && isAbout(rule, find));
		clearSelection();
		setPanel(null);
		setIsLookOpen(false);
		setCorrecting({
			view: "form",
			rule: known,
			find: known?.find ?? find,
			canBeLine: isWhole,
		});
	};

	// ── The bars ───────────────────────────────────────────────────────────
	const openPanel = (tab: PanelTab) => {
		setIsLookOpen(false);
		setCorrecting(null);
		setNoting(null);
		setPanel((current) => (current === tab ? null : tab));
	};
	const pickChapter = (index: number) => {
		goTo(index, {}, true);
		if (isPhone) {
			setPanel(null);
		}
	};
	// The chapter under the thumb while the line is dragged.
	const [dragged, setDragged] = useState<number | null>(null);
	const latestGoTo = useRef(goTo);
	latestGoTo.current = goTo;
	const hasBars = Boolean(sections?.length) && activeIndex >= 0;
	// React's change event comes with every step, this one when it is let go. Not
	// in an effect, which can miss the line when it appears later than the rest.
	const slider = useCallback((input: HTMLInputElement) => {
		const onLetGo = () => {
			setDragged(null);
			latestGoTo.current(Number(input.value), {}, true);
		};
		input.addEventListener("change", onLetGo);
		return () => input.removeEventListener("change", onLetGo);
	}, []);
	const isHere = effectiveProgress?.chapter === activeIndex;
	const isPart = active?.from !== undefined;
	const sectionFraction = isHere
		? effectiveProgress.sectionFraction
		: isPart && text?.chapter.orderIndex === orderIndex
			? shareOf(shown, active.from ?? 0)
			: 0;
	const [startShare, endShare] = [shareOf(shown, from), shareOf(shown, to)];
	const fraction = !isPart
		? sectionFraction
		: isLoaded && endShare > startShare
			? clamp01((sectionFraction - startShare) / (endShare - startShare))
			: 0;
	const chapterWords = words?.[activeIndex];
	const timeLeft =
		fraction >= 1
			? "Chapter finished"
			: chapterWords
				? `${readingTime(chapterWords * (1 - fraction))} left${isPhone ? "" : " in this chapter"}`
				: "";
	const share =
		shareAt(orderIndex, sectionFraction) ??
		(isHere ? effectiveProgress.bookFraction : undefined);
	const percent = (share ?? 0) * 100;
	const howFar =
		share === undefined
			? ""
			: `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
	const pages =
		isPaged && sheets.starts.length > 1
			? pagesAround(sheets, pageCounts.current, firstSheet)
			: { before: 0, all: page.count, isGuess: false };

	// Around the chapter on the page, also while another is fetched.
	const after = nextChapter(chapters, shownIndex, 1);
	const before = nextChapter(chapters, shownIndex, -1);

	const edge = (by: 1 | -1) => {
		const isBack = by < 0;
		const isInert = isPaged
			? isBack
				? isFirst && hasStart && page.index === 0
				: isLast && hasEnd && page.index >= page.count - 1
			: isBack
				? isFirst
				: isLast;
		const what = isPaged ? "page" : "chapter";
		return (
			<button
				// Not disabled, or the wheel would do nothing over it.
				type="button"
				className={`reader-edge-nav ${isBack ? "is-left" : "is-right"} ${isInert ? "is-inert" : ""}`}
				aria-label={isBack ? `Previous ${what}` : `Next ${what}`}
				aria-disabled={isInert}
				tabIndex={-1}
				onClick={() => {
					if (!isInert) {
						if (isPaged) {
							turn(by);
						} else {
							goTo((isBack ? previous : next) ?? -1);
						}
					}
				}}
				// Firefox counts in lines.
				onWheel={(event) =>
					scroller.current?.scrollBy({
						top: event.deltaY * (event.deltaMode === 1 ? 32 : 1),
					})
				}
			>
				<Icon name={isBack ? "chevron-left" : "chevron-right"} size={28} />
			</button>
		);
	};

	const face =
		fontFamily === "serif"
			? "var(--font-display)"
			: fontFamily === "clear"
				? "var(--font-clear)"
				: "var(--font-body)";

	return (
		<RequireAuth
			hasOwnCopy={Boolean(chapters?.length && effectiveProgress !== undefined)}
		>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the bars also come when the keyboard reaches them */}
			<div
				className={`reader-shell is-${layout} ${isQuiet ? "is-quiet" : ""} ${panel ? "has-panel" : ""} ${isLookOpen ? "has-look" : ""} ${isReadAloud ? "has-player" : ""}`}
				data-page={theme}
				style={
					{
						"--reader-size": `${fontSize}px`,
						"--reader-lines": lineHeight,
						"--reader-face": face,
						"--reader-content-w": `${contentWidth}px`,
					} as CSSProperties
				}
				onMouseMove={(event) => {
					if (
						areBarsHidden &&
						!isPhone &&
						(event.clientY < 56 || event.clientY > window.innerHeight - 56)
					) {
						setAreBarsHidden(false);
					}
				}}
			>
				<header className="reader-topbar">
					<Link className="reader-home" to="/library" onClick={startAtTop}>
						<Icon name="chevron-left" size={20} />
						<span>Library</span>
					</Link>
					<div className="reader-book-title">{bookTitle}</div>
					<div className="reader-tools">
						{listening.canSpeak ? (
							<button
								type="button"
								className="reader-icon tooltip"
								data-tooltip={isReadAloud ? "Stop reading aloud" : "Read aloud"}
								data-tooltip-position="bottom"
								aria-label="Read aloud"
								aria-pressed={isReadAloud}
								disabled={!isReadAloud && !canReadAloud}
								onClick={() =>
									isReadAloud ? stopReadingAloud() : readAloudHere()
								}
							>
								<Icon name="speaker" size={20} />
							</button>
						) : null}
						<button
							type="button"
							className="reader-icon tooltip"
							data-tooltip="Search"
							data-tooltip-position="bottom"
							aria-label="Search the book"
							aria-expanded={panel === "search"}
							onClick={() => openPanel("search")}
						>
							<Icon name="search" size={20} />
						</button>
						<button
							type="button"
							className="reader-icon tooltip"
							data-tooltip="Chapters"
							data-tooltip-position="bottom"
							aria-label="Chapters"
							aria-expanded={panel === "chapters" || panel === "saved"}
							onClick={() =>
								panel === "saved" ? setPanel(null) : openPanel("chapters")
							}
						>
							<Icon name="list" size={20} />
						</button>
						<button
							type="button"
							className="reader-icon tooltip reader-bookmark-button"
							data-tooltip={isMarked ? "Remove bookmark" : "Add bookmark"}
							data-tooltip-position="bottom"
							aria-label="Bookmark this place"
							aria-pressed={isMarked}
							disabled={!hasBars || !bookmarks || isBookmarkBusy}
							onClick={toggleBookmark}
						>
							<Icon name="bookmark" size={20} />
						</button>
						<button
							type="button"
							className="reader-icon tooltip"
							data-tooltip="Text and page"
							data-tooltip-position="bottom"
							aria-label="Text and page"
							aria-expanded={isLookOpen}
							onClick={() => {
								setPanel(null);
								setCorrecting(null);
								setNoting(null);
								setIsLookOpen((isOpen) => !isOpen);
							}}
						>
							<Icon name="text" size={22} />
						</button>
					</div>
				</header>

				<div className="reader-content">
					<i ref={line} className="reader-done" aria-hidden />
					{hasText ? edge(-1) : null}
					{hasText ? edge(1) : null}
					{isSlow ? (
						<div
							role="status"
							aria-label="Loading chapter"
							className="reader-busy"
						/>
					) : null}
					{!canShowText ? (
						<div
							role="status"
							aria-label="Finding your place"
							className="reader-main-scroll"
						>
							<div className="reader-text">
								<ParagraphSkeleton />
							</div>
						</div>
					) : (
						// biome-ignore lint/a11y/noStaticElementInteractions: a tap is a shortcut to the bars, which keyboards reach by themselves
						// biome-ignore lint/a11y/useKeyWithClickEvents: see above
						<div
							ref={takeView}
							tabIndex={-1}
							data-layout={layout}
							onPointerDown={onPointerDown}
							onClick={onClick}
							className={`reader-scroll reader-main-scroll ${isSpread ? "is-spread" : ""}`}
						>
							<div
								ref={columns}
								className={`reader-text ${paragraphs === "indented" ? "is-indented" : ""}`}
							>
								{hasStart && opening.at > from ? (
									<ReaderBlocks
										blocks={blocks}
										lines={lines}
										images={images}
										from={from}
										to={opening.at}
										isStart
										onLink={goToLink}
									/>
								) : null}
								{hasStart ? (
									<header className="reader-opening">
										{opening.pictures.map((src) =>
											images[src] ? (
												<img
													key={src}
													src={images[src].url}
													alt=""
													width={images[src].size?.width}
													height={images[src].size?.height}
													className="reader-image"
												/>
											) : null,
										)}
										{opening.label ? <small>{opening.label}</small> : null}
										{/* Before there is a chapter, the book has a name already. */}
										<h1 className="reader-title">
											{opening.name || bookTitle}
										</h1>
									</header>
								) : null}
								{hasText ? (
									sheets.starts
										.slice(firstSheet, lastSheet + 1)
										.map((start, i) => (
											<ReaderBlocks
												key={`${shownId} ${start}`}
												blocks={blocks}
												lines={lines}
												images={images}
												from={start === from ? opening.skip : start}
												to={sheets.starts[firstSheet + i + 1] ?? to}
												isStart={start === from}
												onLink={goToLink}
											/>
										))
								) : seed.isSeeding ? (
									<div role="status" aria-label="Downloading book">
										<ParagraphSkeleton />
										<div className="reader-download">
											<div
												className={seed.done === undefined ? "is-unknown" : ""}
												style={{ width: `${(seed.done ?? 0.33) * 100}%` }}
											/>
										</div>
									</div>
								) : seed.error ? (
									<div className="reader-problem" role="status">
										<p>This book isn't on this device yet. {seed.error}</p>
										<button
											type="button"
											className="btn btn-primary"
											onClick={seed.retry}
										>
											Try again
										</button>
									</div>
								) : isLoaded && text ? null : (
									<div role="status" aria-label="Loading chapter">
										<ParagraphSkeleton />
									</div>
								)}
								{/* Belongs to the text above it, also while the next one is fetched. */}
								{sections && shownIndex >= 0 && text && hasEnd ? (
									<nav
										className="reader-chapter-end"
										aria-label="Chapter navigation"
									>
										{after === null ? (
											<Link className="reader-turn is-next" to="/library">
												<span>
													<small>The end</small>
													<b>Back to your library</b>
												</span>
												<Icon name="arrow-right" size={24} />
											</Link>
										) : (
											<button
												type="button"
												className="reader-turn is-next"
												onClick={() => goTo(after)}
											>
												<span>
													<small>
														Next
														{words?.[after]
															? `, ${readingTime(words[after])}`
															: ""}
													</small>
													<b>{sections[after].title}</b>
												</span>
												<Icon name="arrow-right" size={24} />
											</button>
										)}
										{before === null ? null : (
											<button
												type="button"
												className="reader-turn is-prev"
												onClick={() => goTo(before)}
											>
												Back to {shortTitle(sections[before].title)}
											</button>
										)}
									</nav>
								) : null}
							</div>
							{isPaged ? (
								<i ref={lastPage} className="reader-last-page" aria-hidden />
							) : null}
						</div>
					)}
					{isPaged && hasText ? (
						<div className="reader-page-number" aria-hidden="true">
							{pages.before + page.index + 1} of {pages.isGuess ? "about " : ""}
							{pages.all}
						</div>
					) : null}
				</div>

				{hasBars && sections ? (
					<footer className="reader-botbar">
						<div className="reader-line">
							<button
								type="button"
								className="reader-icon"
								aria-label="Previous chapter"
								onClick={() => goTo(previous ?? -1)}
								disabled={isFirst}
							>
								<Icon name="chevron-left" size={20} />
							</button>
							<input
								ref={slider}
								type="range"
								className="reader-range"
								aria-label="Chapter"
								aria-valuetext={sections[dragged ?? activeIndex]?.title}
								min={0}
								max={Math.max(1, sections.length - 1)}
								disabled={sections.length < 2}
								value={dragged ?? activeIndex}
								style={
									{
										"--done": `${((dragged ?? activeIndex) / Math.max(1, sections.length - 1)) * 100}%`,
									} as CSSProperties
								}
								onChange={(event) => setDragged(Number(event.target.value))}
							/>
							<button
								type="button"
								className="reader-icon"
								aria-label="Next chapter"
								onClick={() => goTo(next ?? -1)}
								disabled={isLast}
							>
								<Icon name="chevron-right" size={20} />
							</button>
						</div>
						<div className="reader-where">
							<span>
								{(activeIndex + 1).toLocaleString()} of{" "}
								{sections.length.toLocaleString()}
							</span>
							<span>{[timeLeft, howFar].filter(Boolean).join(", ")}</span>
						</div>
					</footer>
				) : null}

				{dragged !== null && sections?.[dragged] ? (
					<div className="reader-tip" aria-hidden="true">
						<small>
							{(dragged + 1).toLocaleString()} of{" "}
							{sections.length.toLocaleString()}
						</small>
						<b>{sections[dragged].title}</b>
					</div>
				) : null}

				{cameFrom && dragged === null ? (
					<div className="reader-back">
						<button
							type="button"
							onClick={() => {
								const { sectionIndex, blockIndex, fraction } = cameFrom;
								goToPlace(sectionIndex, blockIndex, fraction, false);
							}}
						>
							Back to{" "}
							{shortTitle(
								titleOf(cameFrom.sectionIndex, cameFrom.blockIndex) ?? "",
							)}
						</button>
						<button
							type="button"
							className="reader-icon"
							aria-label="Stay here"
							onClick={() => setCameFrom(null)}
						>
							<Icon name="close" />
						</button>
					</div>
				) : null}

				{isReadAloud || listening.problem ? (
					<Player
						listening={listening}
						isAway={isAway}
						onStop={stopReadingAloud}
						isOpen={isVoiceOpen}
						setIsOpen={setIsVoiceOpen}
						onShow={() => {
							setIsAway(false);
							goAlong();
						}}
					/>
				) : null}

				{notice ? (
					<div
						key={notice.id}
						className={`reader-bookmark-notice ${notice.isError ? "is-error" : ""}`}
						role="status"
					>
						{notice.message}
					</div>
				) : null}

				{panel ? (
					<ReaderPanel
						tab={panel}
						onTab={setPanel}
						onClose={() => setPanel(null)}
					>
						{panel === "chapters" ? (
							<ChapterList
								titles={titles}
								words={words}
								current={activeIndex}
								onChapter={pickChapter}
								hasFocus={!isPhone}
							/>
						) : panel === "search" ? (
							<SearchList
								query={query}
								onQuery={setQuery}
								hits={hits}
								isSearching={isSearching}
								titleOf={titleOf}
								onMatch={goToMatch}
								hasFocus={!isPhone || !query}
							/>
						) : (
							<>
								<SavedChoice kind={savedKind} onKind={setSavedKind} />
								{savedKind === "highlights" ? (
									<HighlightList
										book={{ title: bookTitle, author: localBook?.author }}
										highlights={highlights}
										cleaner={cleaner}
										titleOf={titleOf}
										onOpen={(highlight) => void openHighlight(highlight)}
										chapterOf={(section, block) =>
											chapterAt(chapters ?? [], section, block)
										}
										onEdit={writeNote}
									/>
								) : (
									<BookmarkList
										bookId={bookId}
										cleaner={cleaner}
										bookmarks={bookmarks}
										titleOf={titleOf}
										isBusy={isBookmarkBusy}
										onOpen={({ sectionIndex, blockIndex, offset }) => {
											// Old ones have pixels here.
											const fraction = offset <= 1 ? offset : 0;
											goToPlace(sectionIndex, blockIndex, fraction);
											if (isPhone) {
												setPanel(null);
											}
										}}
										onRename={(bookmark, label) =>
											withBookmark(
												() => renameBookmark(bookmark.clientKey, label),
												label ? "Bookmark renamed" : "Name removed",
												"Could not rename the bookmark",
											)
										}
										onRemove={(bookmark) => void removeBookmarks([bookmark])}
									/>
								)}
							</>
						)}
					</ReaderPanel>
				) : null}
				{isLookOpen ? (
					<ReaderLook
						settings={settings}
						fontSize={fontSize}
						layout={layout}
						onLayout={(next) => {
							if (next === layout) {
								return;
							}
							setLayout(next);
							// Pages have one sheet at a time, the one with the place.
							const block = held.current?.blockIndex ?? from;
							setDrawn({ id: shownId ?? "", block, up: 0, down: 0 });
							try {
								localStorage.setItem(LAYOUT_KEY, next);
							} catch {
								// Storage unavailable: it lasts until the page closes.
							}
						}}
						corrections={ownRules.length}
						onCorrections={() => {
							setIsLookOpen(false);
							setCorrecting({ view: "list" });
						}}
						onClose={() => setIsLookOpen(false)}
					/>
				) : null}
				{correcting && ownChapters ? (
					<Corrections
						correcting={correcting}
						rules={ownRules}
						series={series}
						bookId={bookId}
						chapters={ownChapters}
						until={furthest}
						hasFocus={!isPhone}
						onView={setCorrecting}
						onAdd={(draft) => void addRule(draft)}
						onChange={(key, change) => void changeRule(key, change)}
						onDone={(message) => {
							setCorrecting(null);
							setNotice({ id: Date.now(), message, isError: false });
						}}
					/>
				) : null}
				{noting ? (
					<NoteSheet
						key={noting.clientKey ?? "new"}
						text={shownText(noting, cleaner)}
						color={noting.color}
						note={noting.note}
						onSave={(change) => {
							void mark({ ...noting, ...change });
							setNoting(null);
						}}
						onRemove={
							noting.clientKey
								? () => {
										void removeHighlight(noting.clientKey ?? "");
										setNoting(null);
									}
								: undefined
						}
						onClose={() => setNoting(null)}
					/>
				) : null}
				{selected && !hasSheet && isLoaded && (canMark || canCorrect) ? (
					<SelectionBar selected={selected}>
						{canMark ? (
							<>
								<MarkColors
									onColor={(color) => {
										const marked = markSelected(color);
										if (marked) {
											void mark(marked);
										}
									}}
								/>
								<i className="reader-selection-line" aria-hidden="true" />
								<button
									type="button"
									onClick={() => {
										const marked = markSelected();
										if (marked) {
											writeNote(marked);
										}
									}}
								>
									<Icon name="note" size={18} />
									Note
								</button>
							</>
						) : null}
						{canCorrect ? (
							<>
								<button type="button" onClick={() => correctSelected(selected)}>
									<Icon name="pencil" size={18} />
									Correct
								</button>
								<button
									type="button"
									onClick={() => {
										setQuery(selected.text);
										clearSelection();
										setIsLookOpen(false);
										setPanel("search");
									}}
								>
									<Icon name="search" size={18} />
									Search
								</button>
								{canReadAloud && selected.blocks.length === 1 ? (
									<button
										type="button"
										onClick={() => {
											const [{ block, from }] = selected.blocks;
											clearSelection();
											readAloudFrom(block, from);
										}}
									>
										<Icon name="speaker" size={18} />
										Listen
									</button>
								) : null}
							</>
						) : null}
					</SelectionBar>
				) : tapped && tappedOne && !hasSheet && isLoaded ? (
					<SelectionBar selected={tapped}>
						<MarkColors
							current={tappedOne.color}
							onColor={(color) => {
								void mark({ ...tappedOne, color });
								setTapped(null);
							}}
						/>
						<i className="reader-selection-line" aria-hidden="true" />
						<button type="button" onClick={() => writeNote(tappedOne)}>
							<Icon name="note" size={18} />
							Note
						</button>
						<button
							type="button"
							onClick={() => {
								void removeHighlight(tappedOne.clientKey);
								setTapped(null);
							}}
						>
							<Icon name="trash" size={18} />
							Remove
						</button>
					</SelectionBar>
				) : null}
			</div>
		</RequireAuth>
	);
}
