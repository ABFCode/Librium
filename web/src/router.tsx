import { createRouter } from "@tanstack/react-router";

// Import the generated route tree
import { routeTree } from "./routeTree.gen";

export const router = createRouter({
	routeTree,

	scrollRestoration: true,
	// A page's code is there before the click is over.
	defaultPreload: "intent",
	defaultPreloadStaleTime: 0,
	// One page fades into the next. See ::view-transition in base.css.
	// Not for a search or a tab, nor for the first page.
	defaultViewTransition: {
		types: ({ fromLocation, pathChanged }) =>
			fromLocation && pathChanged ? [] : false,
	},
});

// Register the router instance for type safety
declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}
