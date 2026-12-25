// Draws books before anyone looks at them, a little at a time, so that the
// library has their pictures at once.
import { currentSky, isSkyAutomatic } from "../sky";
import { hasOwnWordsNow } from "./ownWords";
import {
	bookOnDevice,
	fits,
	keepPicture,
	keptPicture,
	type OpenedBook,
	type Plan,
	pictureOf,
	placeOf,
	planFor,
	type Scene,
} from "./picture";
import { comparePlaces } from "./place";
import { withDrawing } from "./studio";

// Slower devices draw a book when it is looked at, not eight in advance.
const SLOWEST_MS = 4_000;
// Leaves most of every frame to whatever the page is doing.
const FRAME_MS = 3;

// The size of the picture in the library, as in library.css.
const librarySize = () => ({
	width: document.documentElement.clientWidth,
	height: window.innerWidth < 820 ? 566 : 614,
});

let waiting: Scene[] = [];
let current: AbortController | null = null;
let holds = 0;

const isNeeded = async (scene: Scene, { key, spot: { place } }: Plan) => {
	const kept = await keptPicture(scene.bookId, scene);
	// One of an earlier page stays: a page turns when it is looked at.
	return (
		!kept ||
		(comparePlaces(placeOf(kept), place) === 0 &&
			(kept.key !== key || !fits(kept, scene)))
	);
};

const work = async () => {
	if (current || holds > 0 || waiting.length === 0) {
		return;
	}
	const run = new AbortController();
	current = run;
	try {
		while (waiting.length > 0 && !run.signal.aborted) {
			const [scene] = waiting;
			const plan = await planFor(scene);
			if (await isNeeded(scene, plan)) {
				await withDrawing(async (draw) => {
					if (run.signal.aborted) {
						return;
					}
					draw?.resize(scene.width, scene.height);
					if (!draw || draw.pictureMs() > SLOWEST_MS) {
						waiting = [];
						return;
					}
					const blob = await draw.picture(
						plan.look,
						plan.spot,
						run.signal,
						FRAME_MS,
					);
					if (blob && !run.signal.aborted) {
						await keepPicture(pictureOf(plan, blob, draw.canvas));
					}
				});
			}
			if (!run.signal.aborted) {
				waiting = waiting.filter((other) => other !== scene);
			}
		}
	} catch {
		// They are drawn when they are looked at.
		waiting = [];
	} finally {
		current = null;
	}
	// Interrupted, and what interrupted it may be over already.
	void work();
};

/** The most important first. They go before what is still waiting. */
export const drawAhead = (books: OpenedBook[]) => {
	const sky = currentSky();
	const lights = [sky === "day"];
	if (isSkyAutomatic()) {
		lights.push(sky !== "day");
	}
	const setting = { ...librarySize(), hasOwnWords: hasOwnWordsNow() };
	const scenes = lights.flatMap((isDay) =>
		books.map((book) => ({ ...book, ...setting, isDay })),
	);
	const rest = waiting.filter(
		(old) => !scenes.some((scene) => scene.bookId === old.bookId),
	);
	waiting = [...scenes, ...rest].slice(0, 40);
	void work();
};

export const drawAheadOnDevice = async (bookIds: string[]) => {
	const books = await Promise.all(bookIds.map(bookOnDevice));
	drawAhead(books.filter((book) => book !== null));
};

/** Stops while something is drawn that someone is looking at. */
export const holdAhead = () => {
	holds++;
	current?.abort();
	let isHeld = true;
	return () => {
		if (isHeld) {
			isHeld = false;
			holds--;
			void work();
		}
	};
};
