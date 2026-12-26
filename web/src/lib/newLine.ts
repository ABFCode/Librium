import { ConvexReactClient } from "convex/react";
import { api } from "../../convex/_generated/api";
import { PromptWebSocket } from "./promptWebSocket";

export type AuthPath = "/get-session" | "/convex/token";

/**
 * Asks the sign-in server through a live connection of its own. Browsers never
 * share the line of one, not even when every other line to the server is dead.
 */
export const askOnNewLine = async (path: AuthPath, cookie: string) => {
	const client = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL, {
		webSocketConstructor: PromptWebSocket,
		unsavedChangesWarning: false,
	});
	let timer: number | undefined;
	try {
		return await Promise.race([
			client.action(api.authLine.ask, { path, cookie }),
			new Promise<never>((_, reject) => {
				timer = window.setTimeout(
					() => reject(new Error("No answer on a new line either")),
					30_000,
				);
			}),
		]);
	} finally {
		window.clearTimeout(timer);
		void client.close();
	}
};
