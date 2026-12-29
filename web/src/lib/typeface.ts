import { lastLook } from "../hooks/useUserSettings";

const FACES: Record<string, string> = {
	sans: '16px "Hanken Grotesk Variable"',
	clear: '16px "Atkinson Hyperlegible Next Variable"',
};
// It is on this device after the first visit. Otherwise the text doesn't wait.
const PATIENCE_MS = 150;

/** The reader's typeface, or the lines would change right after the first look. */
export const typefaceReady = () =>
	Promise.race([
		document.fonts
			.load(FACES[lastLook().fontFamily ?? ""] ?? '16px "Literata Variable"')
			.catch(() => {}),
		new Promise((resolve) => setTimeout(resolve, PATIENCE_MS)),
	]);
