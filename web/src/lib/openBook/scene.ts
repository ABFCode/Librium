// Keeps a book's own picture on the page. It is drawn once and kept on this
// device. When someone comes back having read on, a page turns, and only then
// is anything drawn live.
import type { LocalBookPicture } from "../db";
import { holdAhead } from "./ahead";
import type { Spot } from "./drawing";
import {
	fits,
	keepPicture,
	keptPicture,
	lastOpenBook,
	pictureOf,
	placeOf,
	planFor,
	rememberOpenBook,
	type Scene,
	type Setting,
	spreadOf,
} from "./picture";
import { comparePlaces } from "./place";
import { warmUp, withDrawing } from "./studio";

const FADE_MS = 450;

/** onMissing: there is no picture of this book, at least for a while. */
export const createScene = (host: HTMLElement, onMissing: () => void) => {
	let run: AbortController | null = null;
	// When the picture on the page was drawn.
	let shown = 0;

	/** Fades a picture in over whatever is there. */
	const show = async (
		{ blob, drawnAt }: Pick<LocalBookPicture, "blob" | "drawnAt">,
		signal: AbortSignal,
	) => {
		if (shown === drawnAt) {
			return;
		}
		const image = new Image();
		const url = URL.createObjectURL(blob);
		image.alt = "";
		image.src = url;
		try {
			await image.decode();
		} catch {
			signal = AbortSignal.abort();
		}
		URL.revokeObjectURL(url);
		if (signal.aborted) {
			return;
		}
		const isFirst = shown === 0;
		shown = drawnAt;
		const before = [...host.children];
		host.append(image);
		await image.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: isFirst ? FADE_MS / 3 : FADE_MS,
			easing: "ease",
		}).finished;
		for (const element of before) {
			element.remove();
		}
	};
	const clear = async () => {
		onMissing();
		shown = 0;
		for (const element of [...host.children]) {
			await element.animate({ opacity: 0 }, FADE_MS / 2).finished;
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
		const [plan] = await Promise.all([
			planFor(scene),
			old && show(old, signal),
		]);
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
			await show(drawn, signal);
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

	return {
		update: (scene: Scene) => {
			rememberOpenBook(scene.bookId);
			begin((signal) => update(scene, signal));
		},
		/** Before the library is there: most likely the same book as last time. */
		guess: (setting: Setting) =>
			begin(async (signal) => {
				const last = lastOpenBook();
				const kept = last ? await keptPicture(last, setting) : undefined;
				if (signal.aborted) {
					return;
				}
				if (kept) {
					await show(kept, signal);
				} else {
					onMissing();
					warmUp();
				}
			}),
		dispose: () => {
			run?.abort();
			host.replaceChildren();
		},
	};
};
