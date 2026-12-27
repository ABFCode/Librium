import { startTransition, useEffect, useState } from "react";

// More than fit on a large screen.
const FIRST = 48;
const PIECES = 8;

// Someone who comes back to a place far down needs everything above it.
let neededBefore = 0;
/** For links that lead to the top of the list. */
export const startAtTop = () => {
	neededBefore = 0;
};

/**
 * How many of a long list to show: enough for the screen at once, and the rest a
 * piece at a time, so that hundreds of books don't hold up the page. Starts over
 * when the key changes.
 */
export const useInPieces = (total: number, key: string): number => {
	const [state, setState] = useState(() => ({
		key,
		count: Math.max(FIRST, neededBefore),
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

	const shown = Math.min(count, total);
	useEffect(() => {
		const note = () => {
			const { scrollY, innerHeight } = window;
			const { scrollHeight } = document.documentElement;
			// Some to spare: not every row is equally high.
			neededBefore =
				scrollY > 700
					? FIRST +
						Math.ceil((shown * (scrollY + 2 * innerHeight)) / scrollHeight)
					: 0;
		};
		window.addEventListener("scroll", note, { passive: true });
		return () => window.removeEventListener("scroll", note);
	}, [shown]);

	return shown;
};
