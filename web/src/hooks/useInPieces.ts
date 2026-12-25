import { startTransition, useEffect, useState } from "react";

// More than fit on a large screen.
const FIRST = 48;
const PIECES = 8;

// Someone who comes back to a place far down needs everything above it.
let wasFarDown = false;

/**
 * How many of a long list to show: enough for the screen at once, and the rest a
 * piece at a time, so that hundreds of books don't hold up the page. Starts over
 * when the key changes.
 */
export const useInPieces = (total: number, key: string): number => {
	const [state, setState] = useState(() => ({
		key,
		count: wasFarDown ? Number.POSITIVE_INFINITY : FIRST,
	}));
	const count = state.key === key ? state.count : FIRST;

	useEffect(() => {
		if (count >= total) {
			return;
		}
		const next = window.setTimeout(() => {
			startTransition(() =>
				setState({
					key,
					count: count + Math.max(FIRST, Math.ceil(total / PIECES)),
				}),
			);
		}, 30);
		return () => window.clearTimeout(next);
	}, [count, total, key]);

	useEffect(() => {
		const note = () => {
			wasFarDown = window.scrollY > 700;
		};
		window.addEventListener("scroll", note, { passive: true });
		return () => window.removeEventListener("scroll", note);
	}, []);

	return Math.min(count, total);
};
