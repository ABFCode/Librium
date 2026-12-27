import { type Look, viewOf } from "./look";
import { loadType, type Spread, setSpread } from "./pages";
import { comparePlaces, type Place } from "./place";
import { createRenderer } from "./renderer";

export type Spot = { place: Place; progress: number; spread: Spread };

const PASSES = 40;
const TURN_MS = 1200;
const MOST_PIXELS = 2e6;
// A whole picture may take this long. It is drawn once, in small pieces.
const SLOWEST_PICTURE_MS = 15_000;
// How long the graphics chip may work on one frame, at rest and while a page
// turns.
const FRAME_MS = 10;
const MOVING_MS = 5;
const SMALLEST_SCALE = 0.34;

const nextFrame = () =>
	new Promise<number>((resolve) => {
		requestAnimationFrame(resolve);
	});

export type Drawing = NonNullable<Awaited<ReturnType<typeof startDrawing>>>;

/** null when this device can't draw the book, or would take too long. */
export const startDrawing = async ({ allowSoftware = false } = {}) => {
	const canvas = document.createElement("canvas");
	canvas.dataset.live = "";
	const [renderer] = await Promise.all([
		createRenderer(canvas, { allowSoftware }),
		loadType(),
	]);
	if (!renderer) {
		return null;
	}
	const perPixel = await renderer.measure(
		viewOf(
			{
				isDay: true,
				shape: "wide",
				cloth: { hue: 0, saturation: 0, lightness: 20 },
				thickness: 0.4,
			},
			0.5,
		),
	);
	if (!allowSoftware && perPixel * MOST_PIXELS * PASSES > SLOWEST_PICTURE_MS) {
		renderer.dispose();
		return null;
	}

	const passMs = () => perPixel * canvas.width * canvas.height;
	const drawMoving = (view: ReturnType<typeof viewOf>) => {
		const scale = Math.min(
			1,
			Math.max(SMALLEST_SCALE, Math.sqrt(MOVING_MS / 2 / passMs())),
		);
		const width = Math.max(2, Math.round(canvas.width * scale));
		const height = Math.max(2, Math.round(canvas.height * scale));
		// Two rays for every pixel are enough to follow. More take the grain out.
		const count = allowSoftware
			? 2
			: Math.min(
					12,
					Math.max(2, Math.floor(MOVING_MS / (passMs() * scale ** 2))),
				);
		renderer.restart();
		for (let i = 0; i < count; i++) {
			renderer.addPass(view, width, height);
		}
		renderer.show(view.isDay);
	};

	return {
		canvas,
		resize: (width: number, height: number) => {
			const density = Math.min(
				2,
				devicePixelRatio || 1,
				Math.sqrt(MOST_PIXELS / (width * height)),
			);
			canvas.width = Math.max(2, Math.round(width * density));
			canvas.height = Math.max(2, Math.round(height * density));
		},
		isLost: () => renderer.isLost(),
		/** How long the graphics chip works on one finished picture. */
		pictureMs: () => (allowSoftware ? 0 : passMs() * PASSES),
		/** Whether a page can turn smoothly enough to be worth watching. */
		canTurn: () => passMs() * 2 * SMALLEST_SCALE ** 2 < 30,
		/** Turns one leaf from one spot to the other. */
		turn: async (
			look: Look,
			from: Spot,
			to: Spot,
			signal: AbortSignal,
			onFirstFrame: () => void,
		) => {
			const isForward = comparePlaces(to.place, from.place) >= 0;
			// The earlier spread lies open, the later one is under the leaf.
			const [earlier, later] = isForward ? [from, to] : [to, from];
			renderer.setSpread(0, setSpread(earlier.spread));
			renderer.setSpread(1, setSpread(later.spread));
			let started = 0;
			for (;;) {
				const now = await nextFrame();
				if (signal.aborted || renderer.isLost()) {
					return;
				}
				const isFirst = started === 0;
				started ||= now;
				const time = Math.min(1, (now - started) / TURN_MS);
				const eased = time * time * (3 - 2 * time);
				drawMoving(
					viewOf(
						look,
						from.progress + (to.progress - from.progress) * eased,
						isForward ? time : 1 - time,
						isForward,
					),
				);
				if (isFirst) {
					onFirstFrame();
				}
				if (time === 1) {
					return;
				}
			}
		},
		/** The finished picture. null when stopped halfway. */
		picture: async (
			look: Look,
			spot: Spot,
			signal: AbortSignal,
			frameMs = FRAME_MS,
		): Promise<Blob | null> => {
			const { width, height } = canvas;
			const view = viewOf(look, spot.progress);
			// In strips, so that the page stays quick while it is drawn.
			const strips = allowSoftware
				? 1
				: Math.min(12, Math.max(1, Math.ceil(passMs() / frameMs)));
			renderer.setSpread(0, setSpread(spot.spread));
			renderer.restart();
			for (let pass = 0; pass < PASSES; pass++) {
				for (let strip = 0; strip < strips; strip++) {
					await nextFrame();
					if (signal.aborted || renderer.isLost()) {
						return null;
					}
					renderer.addPass(view, width, height, [strip, strips]);
				}
				// Before that it is grainier than the moving picture it replaces.
				if (pass > 5) {
					renderer.show(look.isDay);
				}
			}
			return new Promise((resolve) => {
				canvas.toBlob(resolve, "image/jpeg", 0.88);
			});
		},
		dispose: () => {
			renderer.dispose();
			canvas.remove();
		},
	};
};
