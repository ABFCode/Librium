const MB = 1024 * 1024;
const GB = 1024 * MB;

export type Size = { amount: string; unit: "MB" | "GB" };

/** Whole units only, so what is shown is exactly what counts. */
export const inUnit = (bytes: number): Size =>
	bytes > 0 && bytes % GB === 0
		? { amount: String(bytes / GB), unit: "GB" }
		: { amount: String(Math.round(bytes / MB)), unit: "MB" };

/** In MB, or null while it isn't a whole number. */
export const sizeInMb = ({ amount, unit }: Size): number | null =>
	/^\d{1,6}$/.test(amount.trim())
		? Number(amount) * (unit === "GB" ? 1024 : 1)
		: null;

/** An amount and its unit, read as one field. */
export const SizeField = ({
	label,
	hint,
	value,
	onChange,
	isDisabled = false,
}: {
	label: string;
	hint?: string;
	value: Size;
	onChange: (value: Size) => void;
	isDisabled?: boolean;
}) => {
	const isWrong = sizeInMb(value) === null;
	return (
		<div className={isDisabled ? "opacity-50" : ""}>
			<div className="text-sm">{label}</div>
			<div
				className={`mt-1.5 flex h-11 overflow-hidden rounded-[var(--radius-md)] border bg-[color-mix(in_srgb,var(--bg)_70%,transparent)] focus-within:border-[var(--accent)] ${isWrong ? "border-[var(--danger)]" : "border-[var(--outline)]"}`}
			>
				<input
					className="w-full min-w-0 bg-transparent px-3.5 text-lg outline-none"
					inputMode="numeric"
					disabled={isDisabled}
					aria-label={`${label}, amount`}
					aria-invalid={isWrong}
					value={value.amount}
					onChange={(event) =>
						onChange({ ...value, amount: event.target.value })
					}
				/>
				<select
					className="border-l border-[var(--outline)] bg-transparent px-2.5 text-sm text-[var(--muted)] outline-none"
					disabled={isDisabled}
					aria-label={`${label}, unit`}
					value={value.unit}
					onChange={(event) =>
						onChange({ ...value, unit: event.target.value as "MB" | "GB" })
					}
				>
					<option className="text-black">MB</option>
					<option className="text-black">GB</option>
				</select>
			</div>
			<p
				className={`mt-1.5 text-xs ${isWrong ? "text-[var(--danger)]" : "text-[var(--muted-2)]"}`}
			>
				{isWrong ? "Use a whole number." : hint}
			</p>
		</div>
	);
};
