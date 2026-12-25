// How one book looks lying open: its cloth, its ribbon, how thick it is and
// where the camera stands.
import { leafShape } from "./pages";
import type { Vec3, View } from "./renderer";

export type Shape = "wide" | "tall";
export type Cloth = { hue: number; saturation: number; lightness: number };

export type Look = {
	isDay: boolean;
	shape: Shape;
	cloth: Cloth;
	thickness: number;
};

export const shapeOf = (width: number, height: number): Shape =>
	width < height * 1.3 ? "tall" : "wide";

/** From a novella to the longest web novels. Past 1,200 chapters it stays. */
export const thicknessOf = (chapters: number) =>
	0.17 +
	0.47 * Math.min(1, Math.log(Math.max(1, chapters / 28)) / Math.log(43));

/** The colour most of the cover has, as cloth that could be bound with it. */
export const clothOf = (pixels: Uint8ClampedArray): Cloth | null => {
	const hues = Array.from({ length: 24 }, () => ({ weight: 0, x: 0, y: 0 }));
	let light = 0;
	let count = 0;
	for (let i = 0; i < pixels.length; i += 4) {
		const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]].map(
			(value) => value / 255,
		);
		const max = Math.max(r, g, b);
		const chroma = max - Math.min(r, g, b);
		light += (r + g + b) / 3;
		count++;
		if (chroma < 0.04) {
			continue;
		}
		const sixth =
			max === r
				? (g - b) / chroma
				: max === g
					? (b - r) / chroma + 2
					: (r - g) / chroma + 4;
		const hue = (sixth * 60 + 360) % 360;
		const bin = hues[Math.floor(hue / 15) % 24];
		bin.weight += chroma;
		bin.x += Math.cos((hue * Math.PI) / 180) * chroma;
		bin.y += Math.sin((hue * Math.PI) / 180) * chroma;
	}
	if (count === 0) {
		return null;
	}
	const main = hues.reduce((best, bin) =>
		bin.weight > best.weight ? bin : best,
	);
	const share = main.weight / count;
	return {
		hue: Math.round(((Math.atan2(main.y, main.x) * 180) / Math.PI + 360) % 360),
		// A black and white cover gets grey cloth.
		saturation: Math.round(Math.min(48, share * 500)),
		lightness: Math.round(Math.min(36, Math.max(17, (light / count) * 55))),
	};
};

const toLight = ({ hue, saturation, lightness }: Cloth): Vec3 => {
	const s = saturation / 100;
	const l = lightness / 100;
	const channel = (offset: number) => {
		const k = (offset + hue / 30) % 12;
		const value =
			l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return value ** 2.2;
	};
	return [channel(0), channel(8), channel(4)];
};

// Rust on cool cloth, old gold on warm cloth.
const RUST: Cloth = { hue: 12, saturation: 44, lightness: 39 };
const GOLD: Cloth = { hue: 41, saturation: 42, lightness: 53 };
const silkFor = ({ hue }: Cloth) => (hue > 75 && hue < 265 ? RUST : GOLD);

const CAMERAS: Record<
	Shape,
	Pick<View, "camera" | "target" | "shift" | "unit"> & { degrees: number }
> = {
	wide: {
		camera: [-1.75, 2.35, -3.65],
		target: [-0.05, 0.15, 0.72],
		shift: [0.4, 0.06],
		degrees: 52,
		// On a very wide page the book stops growing, or only paper would show.
		unit: (width, height) => Math.min(width / 2, height * 1.2),
	},
	tall: {
		camera: [-1.5, 3.9, -3.3],
		target: [-0.02, 0, 0.85],
		shift: [-0.01, -0.13],
		degrees: 64,
		unit: (_, height) => height * 0.62,
	},
};
const IN_FOCUS: Vec3 = [-0.1, 0.35, 0.25];

const smooth = (t: number) => t * t * (3 - 2 * t);

/** turned: how far the leaf in the air is over, from 0 to 1. null: none is. */
export const viewOf = (
	{ isDay, shape, cloth, thickness }: Look,
	progress: number,
	turned: number | null = null,
	isForward = true,
): View => {
	const { degrees, ...camera } = CAMERAS[shape];
	// Never quite nothing on either side.
	const open = 0.02 + 0.96 * Math.min(1, Math.max(0, progress));
	const ahead = camera.target.map((value, i) => value - camera.camera[i]);
	const far = Math.hypot(...ahead);
	// The near corner leads and the far one follows, so the leaf twists.
	const edge = (lead: number) => {
		const at = (turned ?? 0) + lead * Math.sin(Math.PI * (turned ?? 0));
		return leafShape(smooth(Math.min(1, Math.max(0, at))), open, thickness);
	};
	const lead = isForward ? 0.055 : -0.055;
	return {
		...camera,
		progress: open,
		thickness,
		isDay,
		cloth: toLight(cloth),
		silk: toLight(silkFor(cloth)),
		fieldOfView: (degrees * Math.PI) / 180,
		focus: ahead.reduce(
			(sum, value, i) => sum + (value / far) * (IN_FOCUS[i] - camera.camera[i]),
			0,
		),
		leaf: turned === null ? null : [edge(lead), edge(-lead)],
	};
};
