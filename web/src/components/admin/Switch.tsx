export const Switch = ({
	label,
	isOn,
	isDisabled,
	onChange,
}: {
	label: string;
	isOn: boolean;
	isDisabled?: boolean;
	onChange: (isOn: boolean) => void;
}) => (
	<button
		type="button"
		role="switch"
		aria-checked={isOn}
		aria-label={label}
		disabled={isDisabled}
		className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${isOn ? "bg-[var(--primary,var(--accent))]" : "bg-[var(--surface-3)]"}`}
		onClick={() => onChange(!isOn)}
	>
		<span
			className={`absolute top-1 left-1 h-4 w-4 rounded-full transition-transform ${isOn ? "translate-x-5 bg-[var(--on-primary,#1a1208)]" : "bg-[var(--muted-2)]"}`}
		/>
	</button>
);
