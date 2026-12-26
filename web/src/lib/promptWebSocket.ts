const GIVE_UP_MS = 10_000;

/**
 * Convex waits a minute for a connection that never opens. Closing it earlier
 * makes Convex try again, which helps when only that one try got lost.
 */
export class PromptWebSocket extends WebSocket {
	constructor(url: string | URL, protocols?: string | string[]) {
		super(url, protocols);
		const timer = setTimeout(() => this.close(), GIVE_UP_MS);
		const stop = () => clearTimeout(timer);
		this.addEventListener("open", stop);
		this.addEventListener("close", stop);
	}
}
