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
	planFor,
	type Scene,
	sizeAhead,
} from "./picture";
import { makePrint } from "./prints";
import { withDrawing } from "./studio";

// Slower devices draw a book when it is looked at, not eight in advance.
const SLOWEST_MS = 4_000;
// Leaves most of every frame to whatever the page is doing.
const FRAME_MS = 3;

let waiting: Scene[] = [];
let current: AbortController | null = null;
let holds = 0;

const isNeeded = async (scene: Scene, plan: Plan) => {
	const kept = await keptPicture(scene.bookId, scene);
	if (!kept || kept.key !== plan.key || !fits(kept, scene)) {
		return true;
	}
	if (scene.isDay === (currentSky() === "day")) {
		await makePrint(kept);
	}
	return false;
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
						const picture = pictureOf(plan, blob, draw.canvas);
						await keepPicture(picture);
						if (scene.isDay === (currentSky() === "day")) {
							await makePrint(picture);
						}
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
	const setting = { ...sizeAhead(), hasOwnWords: hasOwnWordsNow() };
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
