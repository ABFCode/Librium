import { useState } from "react";
import { Waiting } from "../Waiting";
import { Card, Quiet } from "./shared";

// Fewer known columns than this say nothing as a chart.
const MIN_KNOWN = 3;

// Two chart forms are all the Overview needs, so no chart library. Each has a
// table twin, and each value is reachable by pointer and keyboard.

export type Column = {
	key: number;
	// Under the axis, and in the tooltip and table.
	short: string;
	label: string;
	// null: nothing was recorded, which is not the same as zero.
	value: number | null;
};

/** Round-number axis: at most four steps, and never fractions of a thing. */
export const axisTicks = (max: number): number[] => {
	const rough = Math.max(1, max) / 4;
	const power = 10 ** Math.floor(Math.log10(rough));
	const step = Math.max(
		1,
		[1, 2, 5, 10].map((n) => n * power).find((s) => s >= rough) ?? 1,
	);
	const count = Math.max(1, Math.ceil(max / step));
	return Array.from({ length: count + 1 }, (_, i) => i * step);
};

const TableToggle = ({
	isTable,
	onToggle,
	title,
}: {
	isTable: boolean;
	onToggle: () => void;
	title: string;
}) => (
	<button
		type="button"
		className="text-xs text-[var(--muted-2)] underline-offset-2 hover:text-[var(--ink)] hover:underline"
		onClick={onToggle}
	>
		{isTable ? "Show chart" : "Show table"}
		<span className="sr-only"> of {title}</span>
	</button>
);

export const ColumnChart = ({
	title,
	headline,
	detail,
	note,
	columns,
	isLoading,
	formatValue,
	formatTick,
}: {
	title: string;
	// The whole period in one number, above the chart.
	headline: string;
	detail: string;
	note?: string;
	columns: Column[];
	isLoading: boolean;
	formatValue: (value: number) => string;
	// The axis, where a plain number doesn't say enough.
	formatTick?: (value: number) => string;
}) => {
	const [isTable, setIsTable] = useState(false);
	const [active, setActive] = useState<number | null>(null);
	const ticks = axisTicks(Math.max(0, ...columns.map((c) => c.value ?? 0)));
	const top = ticks[ticks.length - 1];
	const describe = (column: Column) =>
		column.value === null ? "Not recorded" : formatValue(column.value);
	const shown = active === null ? null : columns[active];
	const last = columns.length - 1;
	const middle = Math.floor(last / 2);

	// A half-loaded chart reads as a real one.
	if (isLoading) {
		return (
			<Card title={title}>
				<div className="h-64">
					<Waiting label="Loading" />
				</div>
			</Card>
		);
	}

	const isDrawn =
		columns.filter((column) => column.value !== null).length >= MIN_KNOWN;

	return (
		<Card
			title={title}
			aside={
				isDrawn ? (
					<TableToggle
						isTable={isTable}
						onToggle={() => setIsTable(!isTable)}
						title={title}
					/>
				) : null
			}
		>
			<p className="-mt-2 mb-5 flex items-baseline gap-2">
				<span className="text-3xl font-semibold">{headline}</span>
				<span className="text-sm text-[var(--muted-2)]">{detail}</span>
			</p>
			{!isDrawn ? (
				<Quiet>The chart starts once there are a few days to show.</Quiet>
			) : isTable ? (
				<div className="max-h-48 overflow-y-auto">
					<table className="w-full text-sm">
						<tbody>
							{columns.map((column) => (
								<tr
									key={column.key}
									className="border-t border-[var(--outline)] first:border-t-0"
								>
									<th
										scope="row"
										className="py-1.5 text-left font-normal text-[var(--muted)]"
									>
										{column.label}
									</th>
									<td className="py-1.5 text-right tabular-nums">
										{describe(column)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<div className="flex gap-2">
					<div
						className={`relative h-40 ${formatTick ? "w-9" : "w-6"} shrink-0 whitespace-nowrap text-right text-[11px] tabular-nums text-[var(--muted-2)]`}
					>
						{ticks.map((tick) => (
							<span
								key={tick}
								className="absolute right-0 translate-y-1/2 leading-none"
								style={{ bottom: `${(tick / top) * 100}%` }}
							>
								{formatTick?.(tick) ?? tick.toLocaleString()}
							</span>
						))}
					</div>
					<div className="min-w-0 flex-1">
						{/* A slider, so arrow keys can walk through the columns. */}
						<div
							className="relative h-40 rounded-sm outline-offset-4"
							role="slider"
							tabIndex={0}
							aria-label={title}
							aria-valuemin={0}
							aria-valuemax={last}
							aria-valuenow={active ?? last}
							aria-valuetext={`${(shown ?? columns[last]).label}: ${describe(shown ?? columns[last])}`}
							onFocus={() => setActive(active ?? last)}
							onBlur={() => setActive(null)}
							onPointerLeave={() => setActive(null)}
							onKeyDown={(event) => {
								const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
								if (step) {
									event.preventDefault();
									setActive(
										Math.min(last, Math.max(0, (active ?? last) + step)),
									);
								}
							}}
						>
							{ticks.map((tick) => (
								<div
									key={tick}
									className="absolute inset-x-0 h-px bg-[var(--outline)]"
									style={{ bottom: `${(tick / top) * 100}%` }}
								/>
							))}
							<div className="absolute inset-0 flex">
								{columns.map((column, index) => (
									<div
										key={column.key}
										className={`flex h-full min-w-0 flex-1 items-end justify-center px-px`}
										onPointerEnter={() => setActive(index)}
									>
										{column.value ? (
											<div
												className={`w-full max-w-6 rounded-t-[4px] bg-[var(--chart)] transition-opacity ${
													active !== null && active !== index
														? "opacity-55"
														: ""
												}`}
												style={{ height: `${(column.value / top) * 100}%` }}
											/>
										) : null}
									</div>
								))}
							</div>
							{shown && active !== null ? (
								<div
									className="menu pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap px-3 py-2 text-xs"
									style={{
										minWidth: 0,
										left: `${((active + 0.5) / columns.length) * 100}%`,
										transform: `translateX(-${((active + 0.5) / columns.length) * 100}%)`,
									}}
								>
									<div className="text-sm font-semibold">{describe(shown)}</div>
									<div className="text-[var(--muted-2)]">{shown.label}</div>
								</div>
							) : null}
						</div>
						<div className="mt-2 flex justify-between text-[11px] text-[var(--muted-2)]">
							<span>{columns[0].short}</span>
							<span>{columns[middle].short}</span>
							<span>{columns[last].short}</span>
						</div>
					</div>
				</div>
			)}
			{note && isDrawn ? (
				<p className="mt-3 text-xs text-[var(--muted-2)]">{note}</p>
			) : null}
		</Card>
	);
};

/** Sideways bars with every value printed, so it needs no axis or table. */
export const BarList = ({
	title,
	rows,
	empty,
	isLoading,
}: {
	title: string;
	isLoading: boolean;
	rows: { key: string; label: string; value: number }[];
	empty: string;
}) => {
	const max = Math.max(...rows.map((row) => row.value), 0);
	return (
		<Card title={title}>
			{isLoading || max === 0 ? (
				isLoading ? (
					<Waiting label="Loading" lines={5} />
				) : (
					<Quiet>{empty}</Quiet>
				)
			) : (
				<ul className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3.5 text-sm">
					{rows.map((row) => (
						<li key={row.key} className="contents">
							<span className="text-[var(--muted)]">{row.label}</span>
							<span className="h-2.5">
								{row.value > 0 ? (
									<span
										className="block h-full min-w-1 rounded-r-[4px] bg-[var(--chart)]"
										style={{ width: `${(row.value / max) * 100}%` }}
									/>
								) : null}
							</span>
							<span className="text-right tabular-nums">
								{row.value.toLocaleString()}
							</span>
						</li>
					))}
				</ul>
			)}
		</Card>
	);
};
