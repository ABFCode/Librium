import { afterEach, expect, it } from "vitest";
import { renderHook } from "vitest-browser-react";
import { startAtTop, useInPieces } from "../hooks/useInPieces";

const page = document.createElement("div");
const scrollTo = async (top: number) => {
	document.body.append(page);
	page.style.height = "20000px";
	window.scrollTo(0, top);
	await new Promise((resolve) => setTimeout(resolve, 50));
};

afterEach(async () => {
	await scrollTo(0);
	page.remove();
});

/** What is there in the moment someone comes back. */
const firstShown = async () => {
	const counts: number[] = [];
	const { unmount } = await renderHook(() =>
		counts.push(useInPieces(1000, "all")),
	);
	await unmount();
	return counts[0];
};
const readTo = async (top: number) => {
	const { result, unmount } = await renderHook(() => useInPieces(1000, "all"));
	await expect.poll(() => result.current, { timeout: 5000 }).toBe(1000);
	await scrollTo(top);
	await unmount();
};

it("starts with a screenful, and with what is needed further down", async () => {
	await readTo(0);
	expect(await firstShown()).toBe(48);

	await readTo(10_000);
	const halfway = await firstShown();
	// Enough to be at the same place, without the books far below it.
	expect(halfway).toBeGreaterThan(500);
	expect(halfway).toBeLessThan(800);

	await readTo(20_000);
	expect(await firstShown()).toBe(1000);
	// The way back that starts at the top.
	startAtTop();
	expect(await firstShown()).toBe(48);

	await readTo(0);
	expect(await firstShown()).toBe(48);
});
