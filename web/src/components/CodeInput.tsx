/** The 6 digits an authenticator app shows. The sixth one submits. */
export const CodeInput = ({
	value,
	onChange,
	onComplete,
	isDisabled,
}: {
	value: string;
	onChange: (value: string) => void;
	onComplete: (code: string) => void;
	isDisabled: boolean;
}) => (
	<input
		className="input py-3 text-center text-2xl tracking-[0.4em] tabular-nums placeholder:text-[var(--surface-3)]"
		// biome-ignore lint/a11y/noAutofocus: the one field of a step the person just asked for
		autoFocus
		type="text"
		inputMode="numeric"
		autoComplete="one-time-code"
		aria-label="6-digit code"
		placeholder="000000"
		// Not disabled: that would drop the keyboard and the place in the field.
		readOnly={isDisabled}
		value={value}
		onChange={(event) => {
			// Pasted codes come with spaces.
			const digits = event.target.value.replace(/\D/g, "").slice(0, 6);
			onChange(digits);
			if (digits.length === 6 && digits !== value) {
				onComplete(digits);
			}
		}}
	/>
);
