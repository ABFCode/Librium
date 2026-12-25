import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useOwnWords } from "../lib/openBook/ownWords";
import {
	type OpenedBook,
	rememberSize,
	roundProgress,
} from "../lib/openBook/picture";
import { createScene } from "../lib/openBook/scene";
import { useSky } from "../lib/sky";

// Drawn beforehand by the same code that draws each book's own picture.
const STILLS = import.meta.glob<string>("../assets/open-book/*.webp", {
	eager: true,
	query: "?url",
	import: "default",
});
const still = (name: string) => STILLS[`../assets/open-book/${name}.webp`];

const lastNames = { full: "", strip: "" };

type StillBookProps = {
	// full: behind a whole page. strip: behind the top of one, where the book
	// also shows progress from 0 to 1.
	view: "full" | "strip";
	progress?: number;
};

/** An open book on a table, behind the page. */
export const StillBook = ({ view, progress = 0.5 }: StillBookProps) => {
	const sky = useSky();
	const step = Math.round(Math.min(1, Math.max(0, progress)) * 4);
	const name = view === "full" ? `full-${sky}` : `strip-${step}-${sky}`;
	// The one before stays under the new one while it fades in, also when the page
	// itself is built again in between.
	const [names, setNames] = useState(() =>
		lastNames[view] && lastNames[view] !== name
			? [lastNames[view], name]
			: [name],
	);
	useEffect(() => {
		lastNames[view] = name;
	}, [view, name]);
	if (names[names.length - 1] !== name) {
		setNames([...names.filter((other) => other !== name).slice(-1), name]);
	}
	return names.map((each) => (
		<picture key={each} className={`is-${view}`}>
			<source
				media={
					view === "full" ? "(max-aspect-ratio: 13/10)" : "(max-width: 735px)"
				}
				srcSet={still(`${each}-tall`)}
			/>
			<img
				src={still(`${each}-wide`)}
				alt=""
				fetchPriority="high"
				decoding="sync"
			/>
		</picture>
	));
};

// Whether the ready-made picture was needed. The page is built twice while someone
// is being recognised, and it should look the same both times.
let wasMissing = false;

// A new cover means new cloth.
type Shown = OpenedBook & { coverUrl?: string };

/** One book, open where someone stopped reading. null: not known yet. */
export const OpenBook = ({ book }: { book: Shown | null }) => {
	const host = useRef<HTMLDivElement>(null);
	const scene = useRef<ReturnType<typeof createScene>>(null);
	const [size, setSize] = useState<{ width: number; height: number }>();
	// The ready-made picture waits until it is known to be needed, or another
	// book would flash by before the right one.
	const [isMissing, setIsMissing] = useState(wasMissing);
	const isDay = useSky() === "day";
	const hasOwnWords = useOwnWords();

	useLayoutEffect(() => {
		const node = host.current;
		if (!node) {
			return;
		}
		const current = createScene(node, () => {
			wasMissing = true;
			setIsMissing(true);
		});
		scene.current = current;
		// Not for every step of a window being dragged.
		let settled = 0;
		const measure = () =>
			setSize({ width: node.clientWidth, height: node.clientHeight });
		measure();
		const observer = new ResizeObserver(() => {
			window.clearTimeout(settled);
			settled = window.setTimeout(measure, 300);
		});
		observer.observe(node);
		return () => {
			window.clearTimeout(settled);
			observer.disconnect();
			current.dispose();
		};
	}, []);

	// Only what is drawn, so that nothing starts over when the rest changes.
	const drawn =
		book && JSON.stringify({ ...book, progress: roundProgress(book.progress) });
	// Before the page is painted, so that coming back never shows it empty.
	useLayoutEffect(() => {
		if (!size?.width || !size.height) {
			return;
		}
		rememberSize(size);
		const setting = { ...size, isDay, hasOwnWords };
		if (drawn) {
			scene.current?.update({ ...(JSON.parse(drawn) as Shown), ...setting });
		} else {
			scene.current?.guess(setting);
		}
	}, [drawn, isDay, hasOwnWords, size]);

	return (
		<div className="scene-picture" aria-hidden="true">
			{isMissing ? <StillBook view="strip" progress={book?.progress} /> : null}
			<div ref={host} className="own-book" />
		</div>
	);
};
