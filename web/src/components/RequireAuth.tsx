import { useNavigate } from "@tanstack/react-router";
import { useConvexAuth } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { authClient } from "../lib/auth-client";

// Remembers that this device was signed in, so local-first content can render
// while offline (Convex cannot confirm auth without a connection). Cleared on
// a confirmed online sign-out.
const WAS_AUTHENTICATED_KEY = "librium:wasAuthenticated";

// How long to wait for auth to resolve before falling back to local content.
// navigator.onLine is not a reliable offline signal (it stays true whenever a
// network interface is up — including against localhost), so the trigger is
// "auth still unresolved after the grace window", which is what offline
// actually looks like: the Convex websocket retrying forever.
const AUTH_GRACE_MS = 2500;

// A failed session check is otherwise only repeated on tab focus or an
// `online` event, and bad Wi-Fi fires neither when it recovers.
const SESSION_RETRY_MS = 10_000;

type RequireAuthProps = {
	children: React.ReactNode;
	// Shown while the sign-in is checked, shaped like the page to come.
	fallback?: React.ReactNode;
};

export const RequireAuth = ({ children, fallback }: RequireAuthProps) => {
	const navigate = useNavigate();
	const { isAuthenticated, isLoading } = useConvexAuth();
	const {
		data: session,
		error: sessionError,
		refetch: refetchSession,
	} = authClient.useSession();
	const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
	const wasAuthenticated =
		typeof window !== "undefined" &&
		window.localStorage.getItem(WAS_AUTHENTICATED_KEY) === "true";

	const hasShown = useRef(false);
	const [authWaitExpired, setAuthWaitExpired] = useState(false);
	useEffect(() => {
		// Never reset: a re-check goes back to loading, and must not swap the
		// open book for the skeleton each time.
		if (sessionError) {
			setAuthWaitExpired(true);
			return;
		}
		if (!isLoading) {
			return;
		}
		const timeout = window.setTimeout(
			() => setAuthWaitExpired(true),
			AUTH_GRACE_MS,
		);
		return () => window.clearTimeout(timeout);
	}, [isLoading, sessionError]);

	useEffect(() => {
		if (!sessionError) {
			return;
		}
		const timeout = window.setTimeout(
			() => void refetchSession(),
			SESSION_RETRY_MS,
		);
		return () => window.clearTimeout(timeout);
	}, [sessionError, refetchSession]);

	// Only the server saying "no session" is a sign-out. On Wi-Fi without
	// internet, navigator.onLine is true and Convex reports a plain signed-out
	// state when the session check fails, or when the check succeeds but the
	// token request after it fails. LocalDatabaseBoundary applies the same rule.
	const keepLocalAccess =
		wasAuthenticated &&
		(isOffline ||
			(isLoading ? authWaitExpired : Boolean(sessionError || session)));

	useEffect(() => {
		if (isAuthenticated) {
			window.localStorage.setItem(WAS_AUTHENTICATED_KEY, "true");
		}
	}, [isAuthenticated]);

	useEffect(() => {
		if (!isLoading && !isAuthenticated && !isOffline && !keepLocalAccess) {
			window.localStorage.removeItem(WAS_AUTHENTICATED_KEY);
			navigate({ to: "/sign-in" });
		}
	}, [isAuthenticated, isLoading, navigate, isOffline, keepLocalAccess]);

	// Offline grace: if this device was previously signed in and auth cannot be
	// confirmed (browser says offline, or the server is unreachable and auth is
	// stuck resolving), render — content comes from IndexedDB and every
	// Convex-dependent feature degrades gracefully. If auth later resolves to a
	// real signed-out state while online, the effect above redirects.
	if (!isAuthenticated && keepLocalAccess) {
		return <>{children}</>;
	}

	// Signing in again behind an open page, as when the session is replaced by
	// turning on two-step sign-in, must not throw away what is on screen.
	if (isLoading && hasShown.current) {
		return <>{children}</>;
	}

	if (isLoading) {
		return fallback !== undefined ? (
			<>{fallback}</>
		) : (
			<div className="min-h-screen px-6 py-10">
				<div className="mx-auto w-full max-w-5xl">
					<div className="surface-soft animate-pulse rounded-2xl p-6">
						<div className="h-3 w-32 rounded-full bg-white/10" />
						<div className="mt-3 h-3 w-48 rounded-full bg-white/5" />
					</div>
				</div>
			</div>
		);
	}

	if (!isAuthenticated) {
		return null;
	}
	hasShown.current = true;

	return <>{children}</>;
};
