import { useEffect } from "react";

/**
 * A phone's keyboard lies over the page without a word to its layout. While this is
 * on, --keyboard says how much of the bottom it covers.
 */
export const useKeyboardRoom = (isOn: boolean) => {
	useEffect(() => {
		const view = window.visualViewport;
		if (!isOn || !view) {
			return;
		}
		const { style } = document.documentElement;
		const measure = () => {
			// Zoomed in, the view is smaller for another reason.
			const isZoomed = view.scale > 1.01;
			const covered = innerHeight - view.height - view.offsetTop;
			style.setProperty(
				"--keyboard",
				`${isZoomed ? 0 : Math.max(0, Math.round(covered))}px`,
			);
		};
		measure();
		view.addEventListener("resize", measure);
		view.addEventListener("scroll", measure);
		return () => {
			view.removeEventListener("resize", measure);
			view.removeEventListener("scroll", measure);
			style.removeProperty("--keyboard");
		};
	}, [isOn]);
};
