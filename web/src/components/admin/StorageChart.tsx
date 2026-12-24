import { useState } from "react";
import { formatStorage } from "../../lib/quotaErrors";
import { ColumnChart } from "./charts";
import { makeColumns, RANGES, type RangeKey, utcDate } from "./periods";
import { Chips, DAY_MS, type ServiceHealth } from "./shared";

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** All files, covers included. Measured once a day by the clean-up. */
export const StorageChart = ({
	health,
}: {
	health: ServiceHealth | undefined;
}) => {
	const [rangeKey, setRangeKey] = useState<RangeKey>("30");
	const range = RANGES.find((r) => r.key === rangeKey) ?? RANGES[1];
	const now = Date.now();
	const since =
		Math.floor(now / DAY_MS) * DAY_MS + DAY_MS - range.days * DAY_MS;
	const measured = health?.storage ?? [];
	const isBig = measured.some((day) => day.bytes >= 5 * GB);
	const unit = isBig ? GB : MB;
	const first = measured[0]?.day;
	// A week shows its last measurement.
	const storedAt = (from: number, to: number) => {
		const inside = measured.filter((d) => d.day >= from && d.day < to);
		return inside.length ? inside[inside.length - 1].bytes / unit : null;
	};
	return (
		<div className="space-y-2">
			<Chips
				label="Period"
				options={RANGES}
				value={rangeKey}
				onChange={setRangeKey}
			/>
			<ColumnChart
				title={`All files, in ${isBig ? "GB" : "MB"}`}
				isLoading={!health}
				note={
					first === undefined
						? "Measured every morning. The first number comes with the next clean-up."
						: first > since
							? `Measured every morning since ${utcDate(first)}. Shaded days are unknown.`
							: "Measured every morning, covers included."
				}
				columns={makeColumns(now, range.days, range.bucketDays, storedAt)}
				formatValue={(value) => formatStorage(value * unit)}
			/>
		</div>
	);
};
