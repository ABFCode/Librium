import type { Sky } from "./sky";

// The mountains behind the library, worked out for the exact width of the page
// so that nothing on them is ever cropped away. Pure: same size, same hills.

export type Palette = {
	top: string;
	middle: string;
	bottom: string;
	sun: string;
	glow: string;
	// Far to near.
	hills: [string, string, string, string];
	mist: string;
	isDark: boolean;
	sunHeight: number;
};

export const PALETTES: Record<Sky, Palette> = {
	dawn: {
		top: "#aab6d6",
		middle: "#f3c6b6",
		bottom: "#ffe9cc",
		sun: "#fff6df",
		glow: "#ffe6b8",
		hills: ["#c9a3b0", "#a98199", "#85657f", "#644a66"],
		mist: "#fff0e6",
		isDark: false,
		sunHeight: 0.42,
	},
	day: {
		top: "#a9cdd3",
		middle: "#d6e6dd",
		bottom: "#f6f2df",
		sun: "#fffef4",
		glow: "#ffffff",
		hills: ["#a5c3c1", "#79a19f", "#527d79", "#345d58"],
		mist: "#ffffff",
		isDark: false,
		sunHeight: 0.29,
	},
	dusk: {
		top: "#33285e",
		middle: "#8d3662",
		bottom: "#d86d44",
		sun: "#ffd693",
		glow: "#f2814a",
		hills: ["#863b65", "#703562", "#4d2856", "#321d45"],
		mist: "#ffa07c",
		isDark: true,
		sunHeight: 0.43,
	},
	night: {
		top: "#080f22",
		middle: "#182c4e",
		bottom: "#3b627f",
		sun: "#f5f1de",
		glow: "#b9d2f5",
		hills: ["#335572", "#25425d", "#193047", "#102234"],
		mist: "#a5cbe4",
		isDark: true,
		sunHeight: 0.29,
	},
};

// library: a walk, with books standing in front. adding: a lower walk under a
// title. welcome: no walk, words in the middle. gate: words on the left and a
// card on the right.
export type View = "library" | "adding" | "welcome" | "gate";

/** Below this width the page has its phone layout, as in mountains.css. */
export const PHONE_WIDTH = 820;
const PAGE_WIDTH = 1320;

type Curve = (x: number) => number;

const random = (seed: number) => {
	let state = seed;
	return () => {
		state = (state * 16807) % 2147483647;
		return state / 2147483647;
	};
};

/** The height of a ridge at x: sharp peaks, soft valleys. */
const ridge = (
	seed: number,
	width: number,
	base: number,
	rise: number,
	sharpness: number,
): Curve => {
	const next = random(seed);
	const span = Math.max(width, 900);
	const waves = Array.from({ length: 6 }, (_, i) => ({
		phase: next() * 6.3,
		frequency: (i + 1) * (0.55 + next() * 0.7),
		size: rise / (i + 1) ** 1.12,
	}));
	return (x) =>
		waves.reduce(
			(y, { phase, frequency, size }) =>
				y -
				(1 - Math.abs(Math.sin(phase + (x / span) * frequency * 3.1))) **
					sharpness *
					size,
			base,
		);
};

const pine = (height: number) => {
	const w = height * 0.2;
	const steps = [
		[w, -height * 0.4],
		[-w * 0.5, 0],
		[w * 0.75, -height * 0.32],
		[-w * 0.4, 0],
		[w * 0.65, -height * 0.36],
		[w * 0.65, height * 0.36],
		[-w * 0.4, 0],
		[w * 0.75, height * 0.32],
		[-w * 0.5, 0],
		[w, height * 0.4],
	];
	return steps.map(([x, y]) => `l${x.toFixed(1)} ${y.toFixed(1)}`).join("");
};

const outline = (
	seed: number,
	width: number,
	height: number,
	curve: Curve,
	roughness: number,
	treeChance = 0,
) => {
	const next = random(seed * 7);
	let path = "";
	for (let x = -6; x <= width + 6; x += 6) {
		const y = curve(x) + (next() - 0.5) * roughness;
		path += `${path ? "L" : "M"}${x} ${y.toFixed(1)}`;
		if (treeChance && next() < treeChance) {
			path += pine(11 + next() * 24);
		}
	}
	return `${path}L${width + 6} ${height + 2}L-6 ${height + 2}Z`;
};

const trace = (from: number, to: number, curve: Curve) => {
	let path = "";
	for (let x = from; x <= to; x += 6) {
		path += `${path ? "L" : "M"}${x.toFixed(0)} ${curve(x).toFixed(1)}`;
	}
	return path;
};

export type Landscape = {
	sun: { x: number; y: number; radius: number };
	// Far to near. `peak` is where its colour starts to fade into mist.
	hills: { path: string; peak: number }[];
	stars: { x: number; y: number; radius: number; opacity: number }[];
	// Where the walk goes, as a function of progress from 0 to 1.
	trail: {
		start: number;
		end: number;
		pathTo: (x: number) => string;
		at: (progress: number) => { x: number; y: number };
	} | null;
	temple: { x: number; y: number; scale: number };
	walkerScale: number;
	// Only where they have a piece of sky to themselves.
	hasBirds: boolean;
};

// Wide page, phone. Placed where the words are not.
const SUN_X: Record<View, [number, number]> = {
	library: [0.68, 0.8],
	adding: [0.68, 0.79],
	welcome: [0.9, 0.8],
	gate: [0.6, 0.8],
};
const SUN_Y: Record<View, [number | null, number]> = {
	library: [null, 0.36],
	adding: [0.42, 0.54],
	welcome: [null, 0.61],
	gate: [0.24, 0.61],
};

export const drawLandscape = (
	width: number,
	height: number,
	palette: Palette,
	view: View,
): Landscape => {
	const isPhone = width < PHONE_WIDTH;
	const hasTrail = view === "library" || view === "adding";
	const scale = Math.min(1, height / 600);
	const curves = [
		ridge(7, width, height * 0.8, 235 * scale, 1.3),
		ridge(23, width, height * 0.82, 165 * scale, 1.2),
		ridge(
			61,
			width,
			view === "library" ? height - (isPhone ? 192 : 196) : height * 0.8,
			view === "adding" ? 34 : (isPhone ? 40 : 66) * scale,
			1.1,
		),
		ridge(101, width, height * 0.89, 34 * scale, 1),
	];
	const hills = curves.map((curve, i) => ({
		path: outline(
			[7, 23, 61, 101][i],
			width,
			height,
			curve,
			[5 * scale, 4 * scale, 0, 1.5][i],
			i === 3 ? 0.42 : 0,
		),
		peak: Math.min(
			...Array.from({ length: 40 }, (_, j) => curve((width * j) / 39)),
		),
	}));

	// Clear of the title on the left, and of the buttons at the top.
	const stars: Landscape["stars"] = [];
	const next = random(97);
	for (let i = 0; i < 90 && palette.isDark; i++) {
		const x = next();
		const y = next() ** 1.4 * height * 0.5;
		const size = next();
		const isClear = hasTrail
			? x > 0.47 &&
				y > (isPhone ? height * 0.29 : 64) &&
				!(isPhone && view === "adding")
			: y > 70 && y < height * 0.2;
		if (isClear) {
			stars.push({
				x: x * width,
				y,
				radius: 0.5 + size,
				opacity: 0.35 + size * 0.5,
			});
		}
	}

	const margin = isPhone ? 24 : Math.max(28, (width - PAGE_WIDTH) / 2) + 6;
	// On a wide page the walk starts beside the button, not behind it.
	const trailStart = isPhone || view === "adding" ? margin : margin + 210;
	const trailCurve: Curve = (x) => curves[2](x) - 1;
	const templeX = width - margin - (isPhone ? 8 : 20);
	const trailEnd = width - margin - (isPhone ? 34 : 58);
	const highest = () => {
		let best = width * 0.8;
		for (let x = best; x < width * 0.97; x += 4) {
			if (curves[1](x) < curves[1](best)) {
				best = x;
			}
		}
		return best;
	};
	const farTempleX = hasTrail ? 0 : highest();

	return {
		sun: {
			x: width * SUN_X[view][isPhone ? 1 : 0],
			y: height * (SUN_Y[view][isPhone ? 1 : 0] ?? palette.sunHeight),
			radius: isPhone ? 46 : 74,
		},
		hills,
		stars,
		trail: hasTrail
			? {
					start: trailStart,
					end: templeX - (isPhone ? 12 : 22),
					pathTo: (x) => trace(trailStart, x, trailCurve),
					at: (progress) => {
						const x =
							trailStart +
							(trailEnd - trailStart) * Math.min(Math.max(progress, 0), 1);
						return { x, y: curves[2](x) };
					},
				}
			: null,
		temple: hasTrail
			? { x: templeX, y: curves[2](templeX) + 3, scale: isPhone ? 0.8 : 1.25 }
			: {
					x: farTempleX,
					y: curves[1](farTempleX) + 5,
					scale: isPhone ? 0.8 : 1.25,
				},
		walkerScale: isPhone ? 1.1 : 1.35,
		hasBirds: !isPhone && view !== "gate",
	};
};
