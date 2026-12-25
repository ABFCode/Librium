import { useCallback, useEffect, useRef, useState } from "react";
import { useOwnWords } from "../lib/openBook/ownWords";
import { createScene, type Scene } from "../lib/openBook/scene";
import { useSky } from "../lib/sky";

// Drawn beforehand by the same code that draws each book's own picture.
const STILLS = import.meta.glob<string>("../assets/open-book/*.webp", {
	eager: true,
	query: "?url",
	import: "default",
});
const still = (name: string) => STILLS[`../assets/open-book/${name}.webp`];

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
	const [names, setNames] = useState([name]);
	// The one before stays under the new one while it fades in.
	if (names[names.length - 1] !== name) {
		setNames([...names.filter((other) => other !== name).slice(-1), name]);
	}
	return names.map((each) => (
		<picture key={each}>
			<source
				media={
					view === "full" ? "(max-aspect-ratio: 13/10)" : "(max-width: 735px)"
				}
				srcSet={still(`${each}-tall`)}
			/>
			<img src={still(`${each}-wide`)} alt="" fetchPriority="high" />
		</picture>
	));
};

type OpenBookProps = Omit<
	Scene,
	"isDay" | "hasOwnWords" | "width" | "height"
> | null;

/** One book, open where someone stopped reading. */
const OwnBook = ({
	onMissing,
	...book
}: NonNullable<OpenBookProps> & { onMissing: () => void }) => {
	const host = useRef<HTMLDivElement>(null);
	const scene = useRef<ReturnType<typeof createScene>>(null);
	const [size, setSize] = useState<{ width: number; height: number }>();
	const isDay = useSky() === "day";
	const hasOwnWords = useOwnWords();

	useEffect(() => {
		const node = host.current;
		if (!node) {
			return;
		}
		const current = createScene(node, onMissing);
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
	}, [onMissing]);

	const { bookId, title, chapters, sectionIndex, progress, coverUrl } = book;
	useEffect(() => {
		if (size && size.width > 0 && size.height > 0) {
			scene.current?.update({
				bookId,
				title,
				chapters,
				sectionIndex,
				progress,
				coverUrl,
				isDay,
				hasOwnWords,
				...size,
			});
		}
	}, [
		bookId,
		title,
		chapters,
		sectionIndex,
		progress,
		coverUrl,
		isDay,
		hasOwnWords,
		size,
	]);
	return <div ref={host} className="own-book" />;
};

export const OpenBook = ({ book }: { book: OpenBookProps }) => {
	// Not before it is known to be needed, or another book would flash by
	// before the right one on every visit.
	const [isMissing, setIsMissing] = useState(false);
	const onMissing = useCallback(() => setIsMissing(true), []);
	return (
		<div className="scene-picture" aria-hidden="true">
			{isMissing ? <StillBook view="strip" progress={book?.progress} /> : null}
			{book ? <OwnBook {...book} onMissing={onMissing} /> : null}
		</div>
	);
};
