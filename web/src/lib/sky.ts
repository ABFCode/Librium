import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

// The light is the app's theme everywhere outside the reader, which keeps its
// own themes. It follows the clock unless this device was told otherwise.
export const SKIES = ["day", "night"] as const;
export type Sky = (typeof SKIES)[number];
export type SkyChoice = Sky | "auto";

const STORAGE_KEY = "librium:sky";
const RECHECK_MS = 60_000;

export const skyAt = (hour: number): Sky =>
	hour >= 6 && hour < 18 ? "day" : "night";

export const choiceFrom = (saved: string | null): SkyChoice => {
	// There used to be four.
	const choice = saved === "dawn" ? "day" : saved === "dusk" ? "night" : saved;
	return SKIES.find((sky) => sky === choice) ?? "auto";
};

const readChoice = (): SkyChoice => {
	try {
		return choiceFrom(localStorage.getItem(STORAGE_KEY));
	} catch {
		return "auto";
	}
};

let choice = readChoice();
const listeners = new Set<() => void>();

export const currentSky = (): Sky =>
	choice === "auto" ? skyAt(new Date().getHours()) : choice;

export const isSkyAutomatic = () => choice === "auto";

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	// Someone who reads through the evening sees it get dark.
	const timer = window.setInterval(listener, RECHECK_MS);
	return () => {
		listeners.delete(listener);
		window.clearInterval(timer);
	};
};

export const setSkyChoice = (next: SkyChoice) => {
	choice = next;
	try {
		localStorage.setItem(STORAGE_KEY, next);
	} catch {
		// Storage unavailable: it lasts until the page closes.
	}
	const tell = () => {
		for (const listener of listeners) {
			listener();
		}
	};
	// Everything changes colour together, instead of each part in its own time.
	if (document.startViewTransition) {
		document.startViewTransition(() => flushSync(tell));
	} else {
		tell();
	}
};

export const useSky = (): Sky => useSyncExternalStore(subscribe, currentSky);

export const useSkyChoice = (): SkyChoice =>
	useSyncExternalStore(subscribe, () => choice);

/** null: no sky, as in the reader. */
export const applySky = (sky: Sky | null) => {
	if (sky) {
		document.body.dataset.sky = sky;
	} else {
		delete document.body.dataset.sky;
	}
};

/** Before the first paint, so the page never flashes another sky. */
export const applyInitialSky = () => {
	if (!location.pathname.startsWith("/reader")) {
		applySky(currentSky());
	}
};
