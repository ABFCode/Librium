import { makePatience } from "./patience";

const patience = makePatience();
const open = new Set<PromptWebSocket>();

/**
 * Convex waits a minute for a connection that never opens, and as long to notice
 * that an open one has died. Closing it earlier makes Convex try again at once.
 */
export class PromptWebSocket extends WebSocket {
	private heardAt = 0;

	constructor(url: string | URL, protocols?: string | string[]) {
		super(url, protocols);
		const timer = setTimeout(() => {
			patience.lost();
			this.close();
		}, patience.ms());
		const heard = () => {
			this.heardAt = Date.now();
		};
		this.addEventListener("open", () => {
			patience.answered();
			clearTimeout(timer);
			heard();
			open.add(this);
		});
		this.addEventListener("message", heard);
		this.addEventListener("close", () => {
			clearTimeout(timer);
			open.delete(this);
		});
	}

	/** Lets go of it now. A browser waits for the other side to say goodbye. */
	leaveIfSilent(ms: number) {
		if (Date.now() - this.heardAt < ms) {
			return;
		}
		open.delete(this);
		const { onclose } = this;
		this.onclose = null;
		this.onmessage = null;
		this.close();
		onclose?.call(this, new CloseEvent("close", { code: 1005 }));
	}
}

/** Opens a new line when nothing at all has come on the one there is. */
export const renewSilentLine = (silentMs: number) => {
	for (const socket of [...open]) {
		socket.leaveIfSilent(silentMs);
	}
};

// The server says something every 15 seconds at least. When nothing comes for a moment
// after the phone was taken out again, the line has died in the pocket.
const WAKE_MS = 4_000;
const SILENT_MS = 20_000;
export const watchWaking = () =>
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") {
			setTimeout(() => renewSilentLine(SILENT_MS), WAKE_MS);
		}
	});
