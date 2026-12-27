import type { CSSProperties, ReactNode } from "react";
import type { Selected } from "../../hooks/useSelection";

type SelectionBarProps = {
	selected: Pick<Selected, "top" | "bottom" | "middle">;
	children: ReactNode;
};

/**
 * What can be done with the words that are selected. Beside them on a computer. On
 * a phone at the bottom, because its own menu is beside them.
 */
export const SelectionBar = ({ selected, children }: SelectionBarProps) => {
	const { top, bottom, middle } = selected;
	const isBelow = top < 130;
	return (
		<div
			role="toolbar"
			aria-label="Selected text"
			className={`reader-selection ${isBelow ? "is-below" : ""}`}
			style={
				{
					"--at": `${isBelow ? bottom : top}px`,
					"--middle": `${middle}px`,
				} as CSSProperties
			}
			// Or the words would no longer be selected.
			onPointerDown={(event) => event.preventDefault()}
			onMouseDown={(event) => event.preventDefault()}
		>
			{children}
		</div>
	);
};
