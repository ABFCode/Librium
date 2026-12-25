import { afterEach, expect, it } from "vitest";
import { allowCutShortFades } from "../lib/softChange";

const original = document.startViewTransition;
afterEach(() => {
	document.startViewTransition = original;
});

it("a fade that is cut short is no error, and both changes are made", async () => {
	const errors: unknown[] = [];
	const note = (event: PromiseRejectionEvent) => {
		event.preventDefault();
		errors.push(event.reason);
	};
	window.addEventListener("unhandledrejection", note);
	allowCutShortFades();
	let changes = 0;
	const change = () => {
		changes++;
	};
	document.startViewTransition(change);
	await document.startViewTransition(change).finished;
	await new Promise((resolve) => setTimeout(resolve, 50));
	window.removeEventListener("unhandledrejection", note);
	expect(changes).toBe(2);
	expect(errors).toEqual([]);
});
