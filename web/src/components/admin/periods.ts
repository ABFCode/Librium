import type { Column } from "./charts";
import { DAY_MS } from "./shared";

export const RANGES = [
	{ key: "7", label: "7 days", days: 7, bucketDays: 1 },
	{ key: "30", label: "30 days", days: 30, bucketDays: 1 },
	{ key: "91", label: "3 months", days: 91, bucketDays: 7 },
] as const;

export type RangeKey = (typeof RANGES)[number]["key"];

export const utcDate = (time: number): string =>
	new Date(time).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});

/** Splits the last `days` UTC days, today included, into equal columns. */
export const makeColumns = (
	now: number,
	days: number,
	bucketDays: number,
	valueIn: (from: number, to: number) => number | null,
): Column[] => {
	const end = Math.floor(now / DAY_MS) * DAY_MS + DAY_MS;
	const size = bucketDays * DAY_MS;
	return Array.from({ length: days / bucketDays }, (_, i) => {
		const from = end - days * DAY_MS + i * size;
		return {
			key: from,
			short: utcDate(from),
			label:
				bucketDays === 1
					? utcDate(from)
					: `${utcDate(from)} to ${utcDate(from + size - DAY_MS)}`,
			value: valueIn(from, from + size),
		};
	});
};
