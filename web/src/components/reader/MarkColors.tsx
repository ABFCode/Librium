import type { HighlightColor } from "../../../convex/highlightColor";
import { COLORS } from "../../hooks/useMarks";

const NAMES: Record<HighlightColor, string> = {
	amber: "Amber",
	moss: "Moss",
	sky: "Sky",
	rose: "Rose",
};

type MarkColorsProps = {
	// Of the highlight that is there already.
	current?: HighlightColor;
	onColor: (color: HighlightColor) => void;
};

export const MarkColors = ({ current, onColor }: MarkColorsProps) => (
	<fieldset className="reader-colors" aria-label="Highlight">
		{COLORS.map((color) => (
			<button
				type="button"
				key={color}
				aria-label={NAMES[color]}
				aria-pressed={color === current}
				onClick={() => onColor(color)}
			>
				<i data-color={color} aria-hidden="true" />
			</button>
		))}
	</fieldset>
);
