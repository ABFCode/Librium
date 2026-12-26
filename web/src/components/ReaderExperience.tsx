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
import { api } from "../../convex/_generated/api";
import { useBookmarkSync } from "../hooks/useBookmarkSync";
import { useBookSearch } from "../hooks/useBookSearch";
import { useBookSeed } from "../hooks/useBookSeed";
import { useChapterImages } from "../hooks/useChapterImages";
import { useProgressSync } from "../hooks/useProgressSync";
import { useUserSettings } from "../hooks/useUserSettings";
import type { BlockPayload } from "../lib/blockText";
import { countChapters, readingTime } from "../lib/bookText";
import { chapterOpening } from "../lib/chapterOpening";
import {
	chaptersOf,
	db,
	deleteLocalBook,
	getLocalBlocks,
	type LocalBookmark,
	localSectionKey,
	nextChapter,
	openable,
} from "../lib/db";
import { measure, measureSinceClick, noteStep } from "../lib/deviceLog";
import { markText } from "../lib/markText";
import { drawAheadOnDevice } from "../lib/openBook/ahead";
import { nameChapter, pickBook } from "../lib/openBook/picked";
import { rememberOpenBook } from "../lib/openBook/picture";
import { bookProgress } from "../lib/progress";
import {
	type Anchor,
	anchorOffset,
	findAnchor,
	lastInView,
	moveTo,
	offsetOf,
	type Place,
	pageWidth,
	settled,
} from "../lib/readerAnchors";
import type { ReaderStart } from "../lib/readerStart";
import type { SearchMatch } from "../lib/searchScan";
import { Icon } from "./Icon";
import { ReaderBlocks } from "./ReaderBlocks";
import { RequireAuth } from "./RequireAuth";
import { BookmarkList } from "./reader/BookmarkList";
import { type ReaderLayout, ReaderLook } from "./reader/ReaderLook";
import {
	ChapterList,
	type PanelTab,
	ReaderPanel,
	SearchList,
	shortTitle,
} from "./reader/ReaderPanel";

// Paragraph-shaped, for a chapter or a book on its way.
const ParagraphSkeleton = () => (
	<div className="reader-skeleton">
		{[94, 100, 97, 88, 99, 91, 58].map((width) => (
			<div key={width} style={{ width: `${width}%` }} />
		))}
	</div>
);

type ReaderSection = {
	_id: string;
	title: string;
	// How many blocks come before the chapter itself.
	front: number;
};

type ReaderExperienceProps = {
	bookId: string;
	// What could be found before the reader opened. It only spares the wait.
	start?: ReaderStart | null;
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
	isEnd?: boolean;
	// To look something up. The bars come back, because they have the way back.
	isLookup?: boolean;
};
const CHAPTER_START: Jump = { place: { blockIndex: 0, fraction: 0 } };

export function ReaderExperience({ bookId, start }: ReaderExperienceProps) {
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
	const chapters = useLiveQuery(
		() => chaptersOf(bookId),
		[bookId],
		start?.chapters,
	);
	const localBook = useLiveQuery(
		() => db.books.get(bookId),
		[bookId],
		start?.book,
	);
	const words = useLiveQuery(
		async () => (await db.contents.get(bookId))?.words,
		[bookId],
	);
	const bookTitle = localBook?.title ?? remoteBook?.title ?? "";
	const sections: ReaderSection[] | undefined = useMemo(
		() =>
			chapters?.map(({ title, orderIndex, front = 0 }) => ({
				_id: localSectionKey(bookId, orderIndex),
				title,
				front,
			})),
		[chapters, bookId],
	);
	const titles = useMemo(
		() => sections?.map((section) => section.title),
		[sections],
	);
	const seed = useBookSeed({
		bookId,
		hasBackup: canQuery && Boolean(remoteBook?.epubKey),
		chapters,
	});

	const { effectiveProgress: saved, saveProgress } = useProgressSync({
		bookId,
		canQuery,
		initial: start?.progress,
	});
	const effectiveProgress = useMemo(
		() =>
			saved &&
			chapters && {
				...saved,
				sectionIndex: openable(chapters, saved.sectionIndex),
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
			() => void countChapters(bookId).catch(() => {}),
			2500,
		);
		return () => window.clearTimeout(timer);
	}, [bookId, chapters]);

	// ── The look ───────────────────────────────────────────────────────────
	const [isLookOpen, setIsLookOpen] = useState(false);
	const settings = useUserSettings();
	const { theme, lineHeight, contentWidth, fontFamily, paragraphs } = settings;
	const fontSize = 16 + settings.fontScale * 2;
	const [layout, setLayout] = useState(savedLayout);
	const isPaged = layout === "pages";
	const [isSpread, setIsSpread] = useState(false);
	const isPhone = useMedia(PHONE_READER_MEDIA);
	const [panel, setPanel] = useState<PanelTab | null>(null);
	const [areBarsHidden, setAreBarsHidden] = useState(false);
	const isQuiet = areBarsHidden && !panel && !isLookOpen;

	// ── The chapter ────────────────────────────────────────────────────────
	const startSectionId = start
		? localSectionKey(bookId, start.chapters[start.sectionIndex].orderIndex)
		: null;
	const [sectionId, setSectionId] = useState(startSectionId);
	const [blocks, setBlocks] = useState<BlockPayload[] | null>(
		start?.blocks ?? null,
	);
	// Which one the blocks belong to. While the next chapter is fetched that is
	// still the one before, and nothing may be placed or saved by its text.
	const [loadedSectionId, setLoadedSectionId] = useState(startSectionId);
	const isLoaded = loadedSectionId === sectionId;
	const [isSlow, setIsSlow] = useState(false);
	const activeIndex = useMemo(
		() => sections?.findIndex((section) => section._id === sectionId) ?? -1,
		[sections, sectionId],
	);
	const shownIndex =
		sections?.findIndex((section) => section._id === loadedSectionId) ?? -1;
	const shownSection = sections?.[shownIndex];
	const hasText = Boolean(blocks?.length);
	const { title: shownTitle = "", front = 0 } = shownSection ?? {};
	const opening = useMemo(() => {
		const {
			at = 0,
			skip,
			...name
		} = chapterOpening(shownTitle, blocks?.slice(front) ?? []);
		const start = front + at;
		const end = front + skip;
		return {
			...name,
			at: start,
			skip: end,
			// Beside the words that it stands in for.
			pictures: (blocks ?? [])
				.slice(start, end)
				.flatMap((block) => block.inlines ?? [])
				.flatMap(({ kind, src }) => (kind === "image" && src ? [src] : [])),
		};
	}, [shownTitle, front, blocks]);
	const images = useChapterImages(bookId, blocks);
	const hasOpened = useRef(false);
	useEffect(() => {
		if (hasText && !hasOpened.current) {
			hasOpened.current = true;
			noteStep("The book is open");
			requestAnimationFrame(() => measureSinceClick("openBook"));
		}
	}, [hasText]);

	const chapterTitle = sections?.[activeIndex]?.title;
	// So that the library has the chapter's name at once on the way back.
	useEffect(() => {
		if (chapterTitle) {
			nameChapter(bookId, activeIndex, chapterTitle);
		}
	}, [bookId, activeIndex, chapterTitle]);

	const orderIndex = chapters?.[activeIndex]?.orderIndex;
	useEffect(() => {
		if (isLoaded || orderIndex === undefined) {
			return;
		}
		let isGone = false;
		const slow = window.setTimeout(() => setIsSlow(true), 250);
		const from = performance.now();
		void getLocalBlocks(bookId, orderIndex)
			.then((next) => {
				if (next && !isGone) {
					setBlocks(next as BlockPayload[]);
					setLoadedSectionId(sectionId);
					if (hasOpened.current) {
						noteStep("Changed chapter");
						requestAnimationFrame(() => measure("chapter", from));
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
	}, [isLoaded, bookId, orderIndex, sectionId]);

	// ── The place in it ────────────────────────────────────────────────────
	const scroller = useRef<HTMLDivElement>(null);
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
	// Where to go in the chapter that is being fetched.
	const pendingJump = useRef<Jump | null>(null);
	// Where the reader was before going elsewhere to look something up.
	const [cameFrom, setCameFrom] = useState<
		(Place & { sectionIndex: number }) | null
	>(null);
	const barScroll = useRef({ last: 0, turn: 0 });
	// How long the text was when it was last placed.
	const counted = useRef("");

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
		const done = Math.min(
			1,
			scrollTop / Math.max(1, scrollHeight - clientHeight),
		);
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
			const place = settled(container, wanted);
			const count = countPages();
			const width = pageWidth(container);
			const offset = isEnd
				? (count - 1) * width
				: (anchorOffset(container, place) ?? 0);
			isTurning.current = false;
			isTouched.current = false;
			moveTo(container, offset);
			putAt.current = offsetOf(container);
			barScroll.current = { last: putAt.current, turn: putAt.current };
			const found = findAnchor(container);
			hold(isEnd ? found : { ...found, ...place });
			setPage({ index: Math.round(putAt.current / width), count });
			showLine(container);
		},
		[countPages, hold, showLine],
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
	// The chapter this visit began in. While it is still the open one, the reader
	// follows a place that arrives from another device.
	const followedSection = useRef(startSectionId);
	const save = () => {
		if (!isLoaded || !hasText || !held.current || activeIndex < 0) {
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
			effectiveProgress.sectionIndex !== activeIndex &&
			sectionId === followedSection.current
		) {
			return;
		}
		const { blockIndex, fraction, sectionFraction } = held.current;
		void saveProgress({
			sectionIndex: activeIndex,
			blockIndex,
			blockOffset: fraction,
			sectionFraction,
		});
	};
	const latestSave = useRef(save);
	latestSave.current = save;
	const savedAt = useRef(0);
	const saveTimer = useRef<number | undefined>(undefined);
	/** At once if that was a while ago, and always when things are quiet again. */
	const saveSoon = useCallback(() => {
		const saveNow = () => {
			savedAt.current = Date.now();
			latestSave.current();
		};
		window.clearTimeout(saveTimer.current);
		saveTimer.current = window.setTimeout(saveNow, 300);
		if (Date.now() - savedAt.current >= 800) {
			saveNow();
		}
	}, []);
	useEffect(() => {
		const saveNow = () => latestSave.current();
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
		(wanted: number, jump: Jump = CHAPTER_START, isLookup = false) => {
			const index = openable(chapters ?? [], wanted);
			const target = sections?.[index];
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
							: { sectionIndex: activeIndex, ...from },
					);
				}
			} else {
				setCameFrom(null);
			}
			setFound(null);
			if (target._id === sectionId && isLoaded) {
				hasMoved.current = false;
				placeAt({ ...jump, isLookup });
				saveSoon();
				return;
			}
			pendingJump.current = { ...jump, isLookup };
			setSectionId(target._id);
		},
		[chapters, sections, activeIndex, sectionId, isLoaded, placeAt, saveSoon],
	);
	const goToLink = useCallback(
		(section: number, blockIndex: number) =>
			goTo(section, { place: { blockIndex, fraction: 0 } }, true),
		[goTo],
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
			hold(findAnchor(container, offset), offset);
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
			const wanted = page.index + by;
			const count = countPages();
			setAreBarsHidden(true);
			if (wanted >= count) {
				goTo(next ?? -1);
			} else if (wanted < 0) {
				goTo(previous ?? -1, { ...CHAPTER_START, isEnd: true });
			} else {
				setPage((current) => ({ ...current, count }));
				showPage(wanted);
			}
		},
		[page.index, next, previous, goTo, showPage, countPages],
	);

	// Opens at the saved chapter, or at the first.
	useEffect(() => {
		if (!sections?.length || effectiveProgress === undefined) {
			return;
		}
		const saved =
			!isRestored.current && effectiveProgress
				? sections[effectiveProgress.sectionIndex]
				: undefined;
		isRestored.current = true;
		const target = saved?._id ?? sectionId ?? sections[0]._id;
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
		const target = sections?.[effectiveProgress.sectionIndex];
		if (target && target._id !== sectionId) {
			followedSection.current = target._id;
			setSectionId(target._id);
		}
	}, [sections, effectiveProgress, sectionId]);

	// Finds the place in a chapter when its text is there, once.
	const placedSection = useRef<string | null>(null);
	useLayoutEffect(() => {
		if (!scroller.current || !sectionId || !isLoaded || !hasText) {
			return;
		}
		const jump = pendingJump.current;
		if (jump) {
			pendingJump.current = null;
			placedSection.current = sectionId;
			hasMoved.current = false;
			placeAt(jump);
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
		placeAt(
			effectiveProgress?.sectionIndex === activeIndex
				? {
						place: {
							blockIndex: effectiveProgress.blockIndex,
							fraction: effectiveProgress.blockOffset,
							sectionFraction: effectiveProgress.sectionFraction,
						},
					}
				: CHAPTER_START,
		);
	}, [sectionId, isLoaded, hasText, effectiveProgress, activeIndex, placeAt]);

	// Also without a scroll, or a chapter that was only opened would be forgotten.
	useEffect(() => {
		if (isLoaded && hasText && placedSection.current === sectionId) {
			latestSave.current();
		}
	}, [isLoaded, hasText, sectionId]);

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
	const isRenewed = useRef(false);
	const openSection = useRef(sectionId);
	openSection.current = sectionId;
	useEffect(() => {
		const isNew = Boolean(wasReadBy.current && readBy);
		const isOther = wasReadBy.current !== readBy;
		wasReadBy.current = readBy;
		if (!isNew || !isOther || activeIndex < 0) {
			return;
		}
		void (async () => {
			const key = localSectionKey(bookId, activeIndex);
			const index = openable(await chaptersOf(bookId), activeIndex);
			const next = await getLocalBlocks(bookId, index);
			// Someone may have gone on to another chapter, which is new already.
			if (!next || openSection.current !== key) {
				return;
			}
			if (index !== activeIndex) {
				pendingJump.current = { place: held.current ?? CHAPTER_START.place };
				setSectionId(localSectionKey(bookId, index));
				return;
			}
			isRenewed.current = placedSection.current === key;
			setBlocks(next as BlockPayload[]);
			setLoadedSectionId(key);
		})();
	}, [readBy, bookId, activeIndex]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: when they are there
	useLayoutEffect(() => {
		if (isRenewed.current && held.current) {
			isRenewed.current = false;
			placeAt({ place: held.current });
		}
	}, [blocks]);

	const isScrollerThere = effectiveProgress !== undefined || !sectionId;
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
			setIsSpread(room >= SPREAD_WIDTH);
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
	useEffect(() => {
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
			showLine(container);
			if (Math.abs(offset - putAt.current) > 2) {
				hasMoved.current = true;
				putAt.current = offset;
				hold(findAnchor(container));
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
	}, [isScrollerThere, isPhone, hold, saveSoon, showLine, showPage]);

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
				return;
			}
			if (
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
			if (isPaged) {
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
	}, [isPaged, turn, showPage, page.count, goTo, next, previous]);

	// So that the space bar and the arrow keys scroll it, without a click first.
	useEffect(() => {
		if (isScrollerThere && !panel) {
			scroller.current?.focus({ preventScroll: true });
		}
	}, [isScrollerThere, panel]);

	// ── Search ─────────────────────────────────────────────────────────────
	const [query, setQuery] = useState("");
	// Going back to an old chapter doesn't hide what comes after it.
	const here = { sectionIndex: activeIndex, blockIndex: bottomBlock };
	const furthest =
		cameFrom && cameFrom.sectionIndex > activeIndex ? cameFrom : here;
	const { hits, isSearching } = useBookSearch({
		bookId,
		chapters,
		isOpen: panel === "search",
		query,
		place: furthest,
	});
	const goToMatch = (match: SearchMatch) => {
		goTo(
			match.sectionIndex,
			{ place: { blockIndex: match.blockIndex, fraction: 0 } },
			true,
		);
		setFound(query);
		if (isPhone) {
			setPanel(null);
		}
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: marks the text of the chapter that is on the page
	useEffect(() => {
		markText(scroller.current, isLoaded ? found : null);
		return () => markText(null, null);
	}, [found, isLoaded, blocks]);

	// ── Bookmarks ──────────────────────────────────────────────────────────
	const { bookmarks, createBookmark, renameBookmark, deleteBookmark } =
		useBookmarkSync({ bookId, canQuery });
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
				bookmark.sectionIndex === activeIndex &&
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
						sectionIndex: activeIndex,
						blockIndex: anchor.blockIndex,
						offset: anchor.fraction,
					}),
				"Bookmark added",
				"Could not add the bookmark",
			);
		}
	};

	// ── The bars ───────────────────────────────────────────────────────────
	const openPanel = (tab: PanelTab) => {
		setIsLookOpen(false);
		setPanel((current) => (current === tab ? null : tab));
	};
	const pickChapter = (index: number) => {
		goTo(index, CHAPTER_START, true);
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
			latestGoTo.current(Number(input.value), CHAPTER_START, true);
		};
		input.addEventListener("change", onLetGo);
		return () => input.removeEventListener("change", onLetGo);
	}, []);
	const fraction =
		effectiveProgress?.sectionIndex === activeIndex
			? effectiveProgress.sectionFraction
			: 0;
	const chapterWords = words?.[activeIndex];
	const timeLeft =
		fraction >= 1
			? "Chapter finished, "
			: chapterWords
				? `${readingTime(chapterWords * (1 - fraction))} left${isPhone ? "" : " in this chapter"}, `
				: "";
	const percent = sections
		? bookProgress(activeIndex, fraction, sections.length) * 100
		: 0;

	// Around the chapter on the page, also while another is fetched.
	const after = nextChapter(chapters, shownIndex, 1);
	const before = nextChapter(chapters, shownIndex, -1);

	const edge = (by: 1 | -1) => {
		const isBack = by < 0;
		const isInert = isPaged
			? isBack
				? isFirst && page.index === 0
				: isLast && page.index >= page.count - 1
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
		<RequireAuth>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the bars also come when the keyboard reaches them */}
			<div
				className={`reader-shell is-${layout} ${isQuiet ? "is-quiet" : ""} ${panel ? "has-panel" : ""} ${isLookOpen ? "has-look" : ""}`}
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
					<Link className="reader-home" to="/library">
						<Icon name="chevron-left" size={20} />
						<span>Library</span>
					</Link>
					<div className="reader-book-title">{bookTitle}</div>
					<div className="reader-tools">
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
							aria-expanded={panel === "chapters" || panel === "bookmarks"}
							onClick={() =>
								panel === "bookmarks" ? setPanel(null) : openPanel("chapters")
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
					{!isScrollerThere ? (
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
							ref={scroller}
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
								{blocks && opening.at > 0 ? (
									<ReaderBlocks
										blocks={blocks}
										images={images}
										to={opening.at}
										onLink={goToLink}
									/>
								) : null}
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
									<h1 className="reader-title">{opening.name || bookTitle}</h1>
								</header>
								{blocks && hasText ? (
									<ReaderBlocks
										blocks={blocks}
										images={images}
										from={opening.skip}
										onLink={goToLink}
									/>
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
								) : isLoaded && blocks ? null : (
									<div role="status" aria-label="Loading chapter">
										<ParagraphSkeleton />
									</div>
								)}
								{/* Belongs to the text above it, also while the next one is fetched. */}
								{sections && shownIndex >= 0 && blocks ? (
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
							{page.index + 1} of {page.count}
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
							<span>
								{timeLeft}
								{percent < 10 ? percent.toFixed(1) : Math.round(percent)}%
							</span>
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

				{cameFrom && titles && dragged === null ? (
					<div className="reader-back">
						<button
							type="button"
							onClick={() => {
								const { sectionIndex, blockIndex, fraction } = cameFrom;
								goTo(sectionIndex, { place: { blockIndex, fraction } });
							}}
						>
							Back to {shortTitle(titles[cameFrom.sectionIndex] ?? "")}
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
								titles={titles}
								onMatch={goToMatch}
								hasFocus={!isPhone || !query}
							/>
						) : (
							<BookmarkList
								bookId={bookId}
								bookmarks={bookmarks}
								titles={titles}
								isBusy={isBookmarkBusy}
								onOpen={({ sectionIndex, blockIndex, offset }) => {
									goTo(
										sectionIndex,
										// Old ones have pixels here.
										{
											place: { blockIndex, fraction: offset <= 1 ? offset : 0 },
										},
										true,
									);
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
					</ReaderPanel>
				) : null}
				{isLookOpen ? (
					<ReaderLook
						settings={settings}
						fontSize={fontSize}
						layout={layout}
						onLayout={(next) => {
							setLayout(next);
							try {
								localStorage.setItem(LAYOUT_KEY, next);
							} catch {
								// Storage unavailable: it lasts until the page closes.
							}
						}}
						onClose={() => setIsLookOpen(false)}
					/>
				) : null}
			</div>
		</RequireAuth>
	);
}
