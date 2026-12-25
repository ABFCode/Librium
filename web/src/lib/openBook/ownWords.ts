import { useSyncExternalStore } from "react";
import { db } from "../db";
import { forgetPrints } from "./prints";

// On unless this device was told otherwise: anyone who sees the library can read
// the page.
const STORAGE_KEY = "librium:own-words";

const read = () => {
	try {
		return localStorage.getItem(STORAGE_KEY) !== "false";
	} catch {
		return true;
	}
};

let isOn = read();
const listeners = new Set<() => void>();

export const setOwnWords = (next: boolean) => {
	isOn = next;
	try {
		localStorage.setItem(STORAGE_KEY, String(next));
	} catch {
		// Storage unavailable: it lasts until the page closes.
	}
	if (!next) {
		forgetPrints();
		void db.bookPictures.filter((picture) => picture.hasOwnWords).delete();
	}
	for (const listener of listeners) {
		listener();
	}
};

export const hasOwnWordsNow = () => isOn;

export const useOwnWords = () =>
	useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => isOn,
	);
