import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
	type Landscape as Drawing,
	drawLandscape,
	PALETTES,
	type Palette,
} from "../lib/landscape";
import { useSky } from "../lib/sky";

const roof = (y: number, half: number) =>
	`M${-half} ${y}Q${-half * 0.6} ${y - 1} ${-half * 0.5} ${y - 7}H${half * 0.5}Q${half * 0.6} ${y - 1} ${half} ${y}Z`;
const TEMPLE = `M-9 2V-12H9V2zM-7.5 -16H7.5V-26H-7.5zM-6 -30H6V-39H-6z${roof(-12, 21)}${roof(-25, 18)}${roof(-38, 15)}M-1 -44h2v-12h-2z`;
const BIRDS = [
	[0.52, 0.2],
	[0.548, 0.17],
	[0.572, 0.215],
	[0.6, 0.15],
];

// Not left to the stylesheet: it is measured, so its own drawing must never
// be able to stretch it.
const ANCHOR = {
	position: "absolute",
	inset: 0,
	overflow: "hidden",
	pointerEvents: "none",
} as const;

type LandscapeProps = {
	// How far along the walk is, from 0 to 1. null: no walk, just the view.
	progress: number | null;
};

/** Fills its parent with the mountains, and shows progress as a walk. */
export const Landscape = ({ progress }: LandscapeProps) => {
	const ref = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const palette = PALETTES[useSky()];
	const hasTrail = progress !== null;

	useLayoutEffect(() => {
		const node = ref.current;
		if (!node) {
			return;
		}
		const measure = () =>
			setSize({ width: node.clientWidth, height: node.clientHeight });
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);

	const drawing = useMemo(
		() =>
			size.width > 0
				? drawLandscape(size.width, size.height, palette, hasTrail)
				: null,
		[size, palette, hasTrail],
	);

	return (
		<div ref={ref} className="land" style={ANCHOR} aria-hidden="true">
			{drawing ? (
				<>
					<View drawing={drawing} palette={palette} {...size} />
					{progress !== null && drawing.trail ? (
						<Walk
							drawing={drawing}
							trail={drawing.trail}
							palette={palette}
							progress={progress}
							{...size}
						/>
					) : null}
				</>
			) : null}
		</div>
	);
};

type ViewProps = {
	drawing: Drawing;
	palette: Palette;
	width: number;
	height: number;
};

const Hill = ({
	index,
	drawing,
	palette,
	height,
}: ViewProps & { index: number }) => {
	const { path, peak } = drawing.hills[index];
	const color = palette.hills[index];
	const isNearest = index === 3;
	return (
		<>
			<linearGradient
				id={`hill-${index}`}
				gradientUnits="userSpaceOnUse"
				x1="0"
				x2="0"
				y1={peak}
				y2={isNearest ? height : height * 0.93}
			>
				<stop stopColor={color} />
				<stop offset={isNearest ? 0.35 : 0.3} stopColor={color} />
				{/* The nearest hill becomes the page, the others sink into mist. */}
				<stop
					offset="1"
					style={{
						stopColor: isNearest
							? "var(--bg)"
							: `color-mix(in srgb, ${color}, ${palette.mist} ${palette.isDark ? 30 : 85}%)`,
					}}
				/>
			</linearGradient>
			<path d={path} fill={`url(#hill-${index})`} />
		</>
	);
};

// Everything that stays put while the walker moves.
const View = memo((props: ViewProps) => {
	const { drawing, palette, width, height } = props;
	const { sun, stars, temple, trail } = drawing;
	const viewBox = `0 0 ${width} ${height}`;
	const mist = `color-mix(in srgb, ${palette.mist} ${palette.isDark ? 33 : 85}%, transparent)`;
	const drawnTemple = (color: string) => (
		<path
			d={TEMPLE}
			fill={color}
			transform={`translate(${temple.x} ${temple.y}) scale(${temple.scale})`}
		/>
	);
	return (
		<>
			<svg viewBox={viewBox} aria-hidden="true">
				<defs>
					<linearGradient id="sky" x1="0" x2="0" y1="0" y2="1">
						<stop stopColor={palette.top} />
						<stop offset=".48" stopColor={palette.middle} />
						<stop offset=".78" stopColor={palette.bottom} />
					</linearGradient>
					<radialGradient id="glow">
						<stop offset=".2" stopColor={palette.glow} stopOpacity=".6" />
						<stop offset=".55" stopColor={palette.glow} stopOpacity=".16" />
						<stop offset="1" stopColor={palette.glow} stopOpacity="0" />
					</radialGradient>
				</defs>
				<rect width={width} height={height} fill="url(#sky)" />
				{stars.map((star) => (
					<circle
						key={`${star.x}-${star.y}`}
						cx={star.x}
						cy={star.y}
						r={star.radius}
						opacity={star.opacity}
						fill="#fff"
					/>
				))}
				<circle cx={sun.x} cy={sun.y} r={sun.radius * 4} fill="url(#glow)" />
				<circle cx={sun.x} cy={sun.y} r={sun.radius} fill={palette.sun} />
				{palette.isDark || sun.radius < 60 ? null : (
					<g
						fill="none"
						stroke={palette.hills[2]}
						strokeWidth="1.6"
						strokeLinecap="round"
						opacity=".8"
					>
						{BIRDS.map(([x, y]) => (
							<path
								key={x}
								d={`M${width * x} ${height * y}q5 -6 9 0q4 -6 9 0`}
							/>
						))}
					</g>
				)}
				<Hill index={0} {...props} />
			</svg>
			<div className="mist" style={{ background: undefined, color: mist }} />
			<svg viewBox={viewBox} aria-hidden="true">
				{trail ? null : drawnTemple(palette.hills[1])}
				<Hill index={1} {...props} />
			</svg>
			<div className="mist is-low" style={{ color: mist }} />
			<svg viewBox={viewBox} aria-hidden="true">
				<Hill index={2} {...props} />
				{trail ? drawnTemple(palette.hills[3]) : null}
				<Hill index={3} {...props} />
			</svg>
		</>
	);
});

const Walk = ({
	drawing,
	trail,
	palette,
	progress,
	width,
	height,
}: ViewProps & {
	trail: NonNullable<Drawing["trail"]>;
	progress: number;
}) => {
	const { x, y } = trail.at(progress);
	const whole = useMemo(() => trail.pathTo(trail.end), [trail]);
	const warm = palette.isDark ? "#ffcf8f" : "var(--seal)";
	const cloak = palette.isDark ? "#0b0f18" : "#1c2c33";
	return (
		<svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
			<defs>
				<radialGradient id="lamp">
					<stop stopColor="#ffcf8f" stopOpacity=".6" />
					<stop offset="1" stopColor="#ffcf8f" stopOpacity="0" />
				</radialGradient>
				{/* Uncovered up to the walker, so both move together. */}
				<clipPath id="walked">
					<rect
						className="walk-reveal"
						width={width}
						height={height}
						style={{ transform: `translateX(${x - width}px)` }}
					/>
				</clipPath>
			</defs>
			<path
				d={whole}
				fill="none"
				stroke={palette.isDark ? "#fff" : "#17302e"}
				strokeOpacity=".34"
				strokeWidth="1.6"
				strokeDasharray="1 7"
				strokeLinecap="round"
			/>
			<path
				d={whole}
				clipPath="url(#walked)"
				fill="none"
				strokeWidth="2.4"
				strokeLinecap="round"
				style={{ stroke: warm }}
			/>
			<g className="walker" style={{ transform: `translate(${x}px, ${y}px)` }}>
				<g transform={`scale(${drawing.walkerScale})`}>
					<g className="walker-step">
						{palette.isDark ? (
							<circle cx="13" cy="-17" r="34" fill="url(#lamp)" />
						) : null}
						<path
							d="M-5.500 0C-6 -9 -4 -17 0 -19C4 -17 6 -9 5.500 0Z"
							fill={cloak}
						/>
						<path
							d="M-10 -19.500L0 -28L10 -19.500Q0 -17.500 -10 -19.500Z"
							fill={palette.isDark ? "#e8b978" : "#b98b4e"}
						/>
						<path d="M9 0L10 -24M10 -22h4" stroke={cloak} strokeWidth="1.6" />
						<rect
							x="11"
							y="-21"
							width="5"
							height="7"
							rx="1.5"
							style={{ fill: warm }}
						/>
					</g>
				</g>
			</g>
		</svg>
	);
};
