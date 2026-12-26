import { useSyncExternalStore } from "react";

/** What keeps the live connection from starting, or null while all is well. */
export type Trouble = "offline" | "signIn" | "socket" | "server";

let trouble: Trouble | null = null;
const listeners = new Set<() => void>();

// Only for ConnectionWatch.
export const setTrouble = (next: Trouble | null): void => {
	if (next !== trouble) {
		trouble = next;
		for (const listener of listeners) {
			listener();
		}
	}
};

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

export const useTrouble = (): Trouble | null =>
	useSyncExternalStore(
		subscribe,
		() => trouble,
		() => null,
	);
