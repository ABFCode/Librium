const MB = 1024 * 1024;
const GB = 1024 * MB;

export type Size = { amount: string; unit: "MB" | "GB" };

/** Text for a size field: whole units only, so what is typed is what counts. */
export const inUnit = (bytes: number): Size =>
	bytes > 0 && bytes % GB === 0
		? { amount: String(bytes / GB), unit: "GB" }
		: { amount: String(Math.round(bytes / MB)), unit: "MB" };

/** In MB, or null while it isn't a whole number. */
export const sizeInMb = ({ amount, unit }: Size): number | null =>
	/^\d{1,6}$/.test(amount.trim())
		? Number(amount) * (unit === "GB" ? 1024 : 1)
		: null;

export const SizeField = ({
	label,
	value,
	onChange,
}: {
	label: string;
	value: Size;
	onChange: (value: Size) => void;
}) => (
	<div className="flex items-center justify-between gap-4">
		<span className="text-sm">{label}</span>
		<span className="flex gap-2">
			<input
				className="input h-9 w-24 text-right text-sm"
				inputMode="numeric"
				aria-label={`${label}, amount`}
				aria-invalid={sizeInMb(value) === null}
				value={value.amount}
				onChange={(event) => onChange({ ...value, amount: event.target.value })}
			/>
			<select
				className="input h-9 w-auto py-1 text-sm"
				aria-label={`${label}, unit`}
				value={value.unit}
				onChange={(event) =>
					onChange({ ...value, unit: event.target.value as "MB" | "GB" })
				}
			>
				<option>MB</option>
				<option>GB</option>
			</select>
		</span>
	</div>
);
