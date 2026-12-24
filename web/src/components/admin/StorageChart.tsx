import { useState } from "react";
import { formatStorage } from "../../lib/quotaErrors";
import { axisTicks } from "./charts";
import { utcDate } from "./periods";
import type { ServiceHealth } from "./shared";

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** How full the bucket was, day by day. Levels, not amounts: hence an area. */
export const StorageChart = ({ days }: { days: ServiceHealth["storage"] }) => {
	const [active, setActive] = useState<number | null>(null);
	const [isTable, setIsTable] = useState(false);
	const max = Math.max(...days.map((day) => day.bytes));
	const unit = max >= 4 * GB ? GB : MB;
	const ticks = axisTicks(max / unit);
	const top = ticks[ticks.length - 1] * unit;
	const first = days[0].day;
	const span = days[days.length - 1].day - first;
	const x = (day: number) => ((day - first) / span) * 100;
	const y = (bytes: number) => 100 - (bytes / top) * 100;
	const line = days.map((d) => `${x(d.day)},${y(d.bytes)}`).join(" L");
	const last = days.length - 1;
	const shown = active === null ? null : days[Math.min(active, last)];
	const nearest = (share: number) => {
		const time = first + share * span;
		return days.reduce(
			(best, day, index) =>
				Math.abs(day.day - time) < Math.abs(days[best].day - time)
					? index
					: best,
			0,
		);
	};

	return (
		<div>
			{isTable ? (
				<div className="h-44 overflow-y-auto">
					<table className="w-full text-sm">
						<tbody>
							{[...days].reverse().map((day) => (
								<tr
									key={day.day}
									className="border-t border-[var(--outline)] first:border-t-0"
								>
									<th
										scope="row"
										className="py-1.5 text-left font-normal text-[var(--muted)]"
									>
										{utcDate(day.day)}
									</th>
									<td className="py-1.5 text-right tabular-nums">
										{formatStorage(day.bytes)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<div className="flex gap-3">
					<div className="relative h-40 w-12 shrink-0 text-right text-[11px] tabular-nums text-[var(--muted-2)]">
						{ticks.map((tick) => (
							<span
								key={tick}
								className="absolute right-0 translate-y-1/2 whitespace-nowrap leading-none"
								style={{ bottom: `${((tick * unit) / top) * 100}%` }}
							>
								{tick === 0
									? "0"
									: `${tick.toLocaleString()} ${unit === GB ? "GB" : "MB"}`}
							</span>
						))}
					</div>
					<div className="min-w-0 flex-1">
						{/* A slider, so arrow keys can walk through the days. */}
						<div
							className="relative h-40 rounded-sm outline-offset-4"
							role="slider"
							tabIndex={0}
							aria-label="Stored, by day"
							aria-valuemin={0}
							aria-valuemax={last}
							aria-valuenow={active ?? last}
							aria-valuetext={`${utcDate((shown ?? days[last]).day)}: ${formatStorage((shown ?? days[last]).bytes)}`}
							onFocus={() => setActive(active ?? last)}
							onBlur={() => setActive(null)}
							onPointerLeave={() => setActive(null)}
							onPointerMove={(event) => {
								const box = event.currentTarget.getBoundingClientRect();
								setActive(nearest((event.clientX - box.left) / box.width));
							}}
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
									style={{ bottom: `${((tick * unit) / top) * 100}%` }}
								/>
							))}
							<svg
								className="absolute inset-0 h-full w-full overflow-visible"
								viewBox="0 0 100 100"
								preserveAspectRatio="none"
								aria-hidden="true"
							>
								<path
									d={`M0,100 L${line} L100,100 Z`}
									fill="var(--chart)"
									opacity="0.12"
								/>
								<path
									d={`M${line}`}
									fill="none"
									stroke="var(--chart)"
									strokeWidth="2"
									strokeLinejoin="round"
									strokeLinecap="round"
									vectorEffect="non-scaling-stroke"
								/>
							</svg>
							{shown ? (
								<>
									<div
										className="absolute inset-y-0 w-px bg-[var(--muted-2)]"
										style={{ left: `${x(shown.day)}%` }}
									/>
									<div
										className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--chart)] ring-2 ring-[var(--surface)]"
										style={{
											left: `${x(shown.day)}%`,
											top: `${y(shown.bytes)}%`,
										}}
									/>
									<div
										className="menu pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap px-3 py-2 text-xs"
										style={{
											minWidth: 0,
											left: `${x(shown.day)}%`,
											transform: `translateX(-${x(shown.day)}%)`,
										}}
									>
										<div className="text-sm font-semibold">
											{formatStorage(shown.bytes)}
										</div>
										<div className="text-[var(--muted-2)]">
											{utcDate(shown.day)}
										</div>
									</div>
								</>
							) : null}
						</div>
						<div className="mt-2 flex justify-between text-[11px] text-[var(--muted-2)]">
							<span>{utcDate(first)}</span>
							<span>{utcDate(days[last].day)}</span>
						</div>
					</div>
				</div>
			)}
			<div className="mt-1 text-right">
				<button
					type="button"
					className="text-xs text-[var(--muted-2)] hover:text-[var(--ink)] hover:underline"
					onClick={() => setIsTable(!isTable)}
				>
					{isTable ? "Show chart" : "Show table"}
				</button>
			</div>
		</div>
	);
};
