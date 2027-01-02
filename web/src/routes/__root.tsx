import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { TanStackDevtools } from "@tanstack/react-devtools";
import {
	createRootRoute,
	Outlet,
	useRouterState,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { type ComponentProps, useEffect, useInsertionEffect } from "react";

import { ConnectionWatch } from "../components/ConnectionWatch";
import Header from "../components/Header";
import { LocalDatabaseBoundary } from "../components/LocalDatabaseBoundary";
import { convexClient } from "../convexClient";
import { authClient } from "../lib/auth-client";
import { activeLocalUserId } from "../lib/db";
import { measure } from "../lib/deviceLog";
import { warmLibrary } from "../lib/keep";
import { applySky, useSky } from "../lib/sky";

// Route-config-driven chrome: any route can opt out of the app header via
// staticData.chrome, which travels with the route regardless of its path.
declare module "@tanstack/react-router" {
	interface StaticDataRouteOption {
		chrome?: boolean;
		// The page starts with a picture, which the header lies on.
		scene?: boolean;
		// For people who aren't signed in: it uses nothing of an account.
		gate?: boolean;
	}
}

export const Route = createRootRoute({
	component: RootLayout,
});

function RootLayout() {
	const discovering = useRouterState({
		select: (state) => state.location.pathname === "/discover",
	});
	const hideChrome = useRouterState({
		select: (state) =>
			state.matches.some((match) => match.staticData.chrome === false),
	});
	const isOverScene = useRouterState({
		select: (state) =>
			state.matches.some((match) => match.staticData.scene === true),
	});
	const isGate = useRouterState({
		select: (state) =>
			state.matches.some((match) => match.staticData.gate === true),
	});
	// When the first page is on the screen.
	useEffect(() => {
		requestAnimationFrame(() => measure("start", 0));
	}, []);
	// Wherever someone starts, the library is ready when they go there.
	useEffect(() => {
		if (activeLocalUserId() === null) {
			return;
		}
		const later = window.setTimeout(warmLibrary, 1000);
		return () => window.clearTimeout(later);
	}, []);
	// The reader has no header and its own themes.
	const sky = useSky();
	// Before anything inside is measured, or all of it would be styled twice.
	useInsertionEffect(
		() => applySky(hideChrome ? null : sky),
		[hideChrome, sky],
	);
	return (
		<>
			<ConvexBetterAuthProvider
				client={convexClient}
				// The crossDomain client plugin's inferred session type doesn't
				// satisfy the provider's AuthClient shape (library typing mismatch,
				// no runtime impact) — cast to the prop's own expected type.
				authClient={
					authClient as unknown as ComponentProps<
						typeof ConvexBetterAuthProvider
					>["authClient"]
				}
			>
				<ConnectionWatch />
				<LocalDatabaseBoundary isGate={isGate}>
					{hideChrome ? null : (
						<Header
							discovering={discovering}
							isOverScene={isOverScene}
							isForMembers={isOverScene && !isGate}
						/>
					)}
					<Outlet />
				</LocalDatabaseBoundary>
			</ConvexBetterAuthProvider>
			{/* Not in tests, where its badge lies over the page. */}
			{navigator.webdriver ? null : (
				<TanStackDevtools
					config={{
						position: "bottom-right",
					}}
					plugins={[
						{
							name: "Tanstack Router",
							render: <TanStackRouterDevtoolsPanel />,
						},
					]}
				/>
			)}
		</>
	);
}
