// Keeps a book's own picture on the page. It is drawn once and kept on this
// device. When someone comes back having read on, a page turns, and only then
// is anything drawn live.
import { holdAhead } from "./ahead";
import type { Spot } from "./drawing";
import { shapeOf } from "./look";
import {
	fits,
	keepPicture,
	keptPicture,
	lastOpenBook,
	pictureOf,
	placeOf,
	planFor,
	type Scene,
	type Setting,
	spreadOf,
} from "./picture";
import { comparePlaces } from "./place";
import { makePrint, type Print, readyPrint } from "./prints";
import { warmUp, withDrawing } from "./studio";

const FADE_MS = 260;

/** onMissing: there is no picture of this book, at least for a while. */
export const createScene = (host: HTMLElement, onMissing: () => void) => {
	let run: AbortController | null = null;
	let shown: Print | null = null;
	// The book that was open when the page came up. Only its pages turn: when
	// someone picks another book, that book is simply there.
	let arrivedWith: string | null = null;

	/** Puts a picture over whatever is there. At once when there is nothing. */
	const show = async (print: Print) => {
		if (shown === print && host.contains(print.canvas)) {
			return;
		}
		shown = print;
		const before = [...host.children].filter((it) => it !== print.canvas);
		if (host.contains(print.canvas)) {
			// Still there, under a page that was turning.
			for (const element of before) {
				element.remove();
			}
			return;
		}
		for (const animation of print.canvas.getAnimations()) {
			animation.cancel();
		}
		host.append(print.canvas);
		if (before.length > 0) {
			await print.canvas.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS)
				.finished;
		}
		for (const element of before) {
			element.remove();
		}
	};
	const clear = async () => {
		onMissing();
		shown = null;
		for (const element of [...host.children]) {
			await element.animate({ opacity: 0 }, FADE_MS).finished;
			element.remove();
		}
	};

	const update = async (scene: Scene, signal: AbortSignal) => {
		const old = await keptPicture(scene.bookId, scene);
		if (signal.aborted) {
			return;
		}
		if (!old) {
			onMissing();
		}
		const print = old && (await makePrint(old));
		if (signal.aborted) {
			return;
		}
		if (print) {
			// Interrupted when something else is shown meanwhile.
			void show(print).catch(() => {});
		}
		const plan = await planFor(scene);
		if (signal.aborted || (old?.key === plan.key && fits(old, scene))) {
			return;
		}

		// Nothing of this book to show yet: don't leave another one up for long.
		const wait = old ? 0 : window.setTimeout(clear, 1200);
		signal.addEventListener("abort", () => window.clearTimeout(wait));
		await withDrawing(async (draw) => {
			if (signal.aborted) {
				return;
			}
			if (!draw) {
				window.clearTimeout(wait);
				await clear();
				return;
			}
			draw.resize(scene.width, scene.height);
			const step = old ? comparePlaces(plan.spot.place, placeOf(old)) : 0;
			if (
				old &&
				step !== 0 &&
				arrivedWith === scene.bookId &&
				!matchMedia("(prefers-reduced-motion: reduce)").matches &&
				draw.canTurn() &&
				!document.hidden
			) {
				const from: Spot = {
					place: placeOf(old),
					progress: old.progress,
					spread: await spreadOf(scene, placeOf(old), old.progress),
				};
				await draw.turn(plan.look, from, plan.spot, signal, () => {
					shown = null;
					host.append(draw.canvas);
					draw.canvas.animate([{ opacity: 0 }, { opacity: 1 }], 200);
				});
			}
			const blob = signal.aborted
				? null
				: await draw.picture(plan.look, plan.spot, signal);
			window.clearTimeout(wait);
			if (!blob || signal.aborted) {
				draw.canvas.remove();
				return;
			}
			const drawn = pictureOf(plan, blob, draw.canvas);
			await keepPicture(drawn);
			const finished = await makePrint(drawn);
			if (signal.aborted) {
				draw.canvas.remove();
				return;
			}
			await show(finished);
		});
	};

	const begin = (work: (signal: AbortSignal) => Promise<void>) => {
		run?.abort();
		const current = new AbortController();
		run = current;
		const release = holdAhead();
		void work(current.signal)
			.catch(() => {
				// The ready-made picture stays.
			})
			.finally(release);
	};

	/** What can be there in this very frame. */
	const showReady = (bookId: string, setting: Setting) => {
		const print = readyPrint({
			bookId,
			sky: setting.isDay ? "day" : "night",
			shape: shapeOf(setting.width, setting.height),
		});
		if (print) {
			// Interrupted when something else is shown meanwhile.
			void show(print).catch(() => {});
		}
	};

	return {
		update: (scene: Scene) => {
			arrivedWith ??= scene.bookId;
			showReady(scene.bookId, scene);
			begin((signal) => update(scene, signal));
		},
		/** Before the library is there: most likely the same book as last time. */
		guess: (setting: Setting) => {
			const last = lastOpenBook();
			if (last) {
				showReady(last, setting);
			}
			begin(async (signal) => {
				const kept = last ? await keptPicture(last, setting) : undefined;
				if (kept) {
					const print = await makePrint(kept);
					if (!signal.aborted) {
						await show(print);
					}
				} else if (!signal.aborted) {
					onMissing();
					warmUp();
				}
			});
		},
		dispose: () => {
			run?.abort();
			host.replaceChildren();
		},
	};
};
