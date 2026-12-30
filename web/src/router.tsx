import { createRouter } from "@tanstack/react-router";

// Import the generated route tree
import { routeTree } from "./routeTree.gen";

export const router = createRouter({
	routeTree,

	// The reader finds its own place, and by the text. The pixels of last time would
	// be another place as soon as the lines are different.
	scrollRestoration: ({ location }) =>
		!location.pathname.startsWith("/reader/"),
	// A page's code is there before the click is over.
	defaultPreload: "intent",
	defaultPreloadStaleTime: 0,
	// One page fades into the next. See ::view-transition in base.css.
	// Open a book directly. Capturing the whole shelf and fading it over
	// the text delays reading, especially on large shelves.
	defaultViewTransition: {
		types: ({ fromLocation, toLocation, pathChanged }) =>
			fromLocation && pathChanged && !toLocation.pathname.startsWith("/reader/")
				? []
				: false,
	},
});

// Register the router instance for type safety
declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}
