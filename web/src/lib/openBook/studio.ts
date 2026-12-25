// The one renderer everything shares. It is started when something has to be
// drawn and dropped soon after, so that it costs nothing at rest.
import type { Drawing } from "./drawing";

const IDLE_MS = 8_000;

let drawing: Promise<Drawing | null> | null = null;
let users = 0;
let idle = 0;
// Remembered until the page closes, so that a device that can't draw the book
// finds out only once.
let cannotDraw = false;

const rest = () => {
	const finished = drawing;
	drawing = null;
	void finished?.then((it) => it?.dispose());
};

const start = async () => {
	if (cannotDraw) {
		return null;
	}
	if ((await drawing)?.isLost()) {
		rest();
	}
	drawing ??= import("./drawing")
		.then((module) =>
			module.startDrawing({
				allowSoftware: import.meta.env.VITE_SOFTWARE_BOOK === "true",
			}),
		)
		.catch(() => null);
	const ready = await drawing;
	cannotDraw ||= !ready;
	return ready;
};

/** null when this device can't draw. */
export const withDrawing = async (
	work: (drawing: Drawing | null) => Promise<void>,
) => {
	users++;
	window.clearTimeout(idle);
	try {
		await work(await start());
	} finally {
		users--;
		if (users === 0) {
			idle = window.setTimeout(rest, IDLE_MS);
		}
	}
};

/** Gets the renderer ready while there is still something else to wait for. */
export const warmUp = () => void withDrawing(async () => {});

/** For tests: as if the page had just opened. */
export const resetStudio = () => {
	window.clearTimeout(idle);
	rest();
	cannotDraw = false;
};
