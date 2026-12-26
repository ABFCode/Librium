import { useConvexAuth, useConvexConnectionState } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { convexClient } from "../convexClient";
import { authClient } from "../lib/auth-client";
import { setTrouble, type Trouble } from "../lib/connection";
import { activeLocalUserId } from "../lib/db";
import { measure, noteStep, reportProblem } from "../lib/deviceLog";
import { tokenRequest } from "../lib/tokenRetry";

// Most waits are over long before.
const PATIENCE_MS = 10_000;
const CHECK_MS = 2_000;

/** Whether the live connection's server answers a plain request. */
const canReachServer = () =>
	fetch(`${convexClient.url}/version`, {
		mode: "no-cors",
		cache: "no-store",
		signal: AbortSignal.timeout(5_000),
	}).then(
		() => true,
		() => false,
	);

/**
 * Notices when the live connection doesn't start or stays away, which nothing
 * else in the app would say: books and places come from the device meanwhile.
 */
export const ConnectionWatch = () => {
	const { isAuthenticated } = useConvexAuth();
	const { isWebSocketConnected } = useConvexConnectionState();
	const { data: session } = authClient.useSession();
	const hasSession = Boolean(session?.user);
	const isExpected = hasSession || activeLocalUserId() !== null;
	const isConnected = isAuthenticated && isWebSocketConnected;
	const latest = useRef({ hasSession, isWebSocketConnected });
	latest.current = { hasSession, isWebSocketConnected };

	// Only a start that nobody had to type a password for.
	const [wasSignedIn] = useState(isExpected);
	const hasConnected = useRef(false);
	useEffect(() => {
		if (!isConnected) {
			if (hasConnected.current) {
				noteStep("Connection lost");
			}
			return;
		}
		noteStep("Connected");
		if (!hasConnected.current && wasSignedIn) {
			measure("connect", 0);
		}
		hasConnected.current = true;
	}, [isConnected, wasSignedIn]);

	useEffect(() => {
		if (!isExpected || isConnected) {
			setTrouble(null);
			return;
		}
		let waited = 0;
		let isGone = false;
		const look = async () => {
			// A page in the background is held back, and its connection may be closed.
			if (document.visibilityState === "hidden") {
				waited = 0;
				return;
			}
			waited += CHECK_MS;
			if (waited < PATIENCE_MS) {
				return;
			}
			if (!navigator.onLine) {
				setTrouble("offline");
				return;
			}
			const { hasSession, isWebSocketConnected } = latest.current;
			const next: Trouble =
				!hasSession || tokenRequest.isWaiting
					? "signIn"
					: isWebSocketConnected
						? "server"
						: "socket";
			setTrouble(next);
			if (waited > PATIENCE_MS) {
				return;
			}
			const isReachable = await canReachServer();
			if (isGone) {
				return;
			}
			const { connectionRetries, hasEverConnected } =
				convexClient.connectionState();
			reportProblem(
				"connection",
				{
					signIn: hasSession
						? "No access token from the sign-in server"
						: "No answer to the sign-in check",
					socket: isReachable
						? "The live connection doesn't open, though its server answers"
						: "The live connection's server can't be reached",
					server: "Connected, but the server doesn't confirm the sign-in",
				}[next],
				[
					`Server answers a plain request: ${isReachable ? "yes" : "no"}`,
					`Tries that failed: ${connectionRetries}`,
					`Was connected before: ${hasEverConnected ? "yes" : "no"}`,
				].join("\n"),
			);
		};
		const interval = window.setInterval(() => void look(), CHECK_MS);
		return () => {
			isGone = true;
			window.clearInterval(interval);
		};
	}, [isExpected, isConnected]);

	return null;
};
