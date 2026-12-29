import { useSyncExternalStore } from "react";

// How long to wait for auth to resolve before falling back to local content.
// navigator.onLine is not a reliable offline signal (it stays true whenever a
// network interface is up — including against localhost), so the trigger is
// "auth still unresolved after the grace window", which is what offline
// actually looks like: the Convex websocket retrying forever.
export const AUTH_GRACE_MS = 2500;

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
