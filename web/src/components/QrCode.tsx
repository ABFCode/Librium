import { encode } from "uqr";

/** Drawn here in the browser: what it holds must not go to anyone else. */
export const QrCode = ({ text, label }: { text: string; label: string }) => {
	const { data, size } = encode(text, { border: 2 });
	const path = data
		.flatMap((row, y) =>
			row.map((isDark, x) => (isDark ? `M${x} ${y}h1v1h-1z` : "")),
		)
		.join("");
	return (
		<svg
			viewBox={`0 0 ${size} ${size}`}
			className="h-48 w-48 rounded-[var(--radius-md)] bg-white p-1"
			shapeRendering="crispEdges"
			role="img"
			aria-label={label}
		>
			{/* Black on white in every theme, or cameras can't read it. */}
			<path d={path} fill="#000" />
		</svg>
	);
};
