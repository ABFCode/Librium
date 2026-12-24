import { useSyncExternalStore } from "react";

// The sky is the app's theme everywhere outside the reader, which keeps its own
// themes. It follows the clock unless this device was told otherwise.
export const SKIES = ["dawn", "day", "dusk", "night"] as const;
export type Sky = (typeof SKIES)[number];
export type SkyChoice = Sky | "auto";

const STORAGE_KEY = "librium:sky";
const RECHECK_MS = 60_000;

export const skyAt = (hour: number): Sky => {
	if (hour < 5 || hour >= 20) {
		return "night";
	}
	return hour < 9 ? "dawn" : hour < 17 ? "day" : "dusk";
};

const isChoice = (value: string | null): value is SkyChoice =>
	value === "auto" || SKIES.some((sky) => sky === value);

const readChoice = (): SkyChoice => {
	try {
		const saved = localStorage.getItem(STORAGE_KEY);
		return isChoice(saved) ? saved : "auto";
	} catch {
		return "auto";
	}
};

let choice = readChoice();
const listeners = new Set<() => void>();

const currentSky = (): Sky =>
	choice === "auto" ? skyAt(new Date().getHours()) : choice;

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
	for (const listener of listeners) {
		listener();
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
