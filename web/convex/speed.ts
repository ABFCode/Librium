// How long things take, kept as counts per range instead of single times: that
// is small, can be added up over days, and says nothing about anyone. Each
// range ends about 1.4 times further than the one before, from 50 ms to 5 min.
// Used by the backend and by the admin page.

const FIRST_MS = 50;
export const RANGES = 26;

export const rangeOf = (ms: number): number =>
	Math.min(
		RANGES - 1,
		Math.max(0, Math.ceil(2 * Math.log2(Math.max(1, ms) / FIRST_MS))),
	);

const endOf = (range: number): number => FIRST_MS * 2 ** (range / 2);

/** The time that this share of all was done in, to within a fifth or so. */
export const timeAt = (counts: number[], share: number): number | null => {
	const total = counts.reduce((sum, count) => sum + count, 0);
	if (total === 0) {
		return null;
	}
	let left = total * share;
	for (const [range, count] of counts.entries()) {
		if (count > 0 && left <= count) {
			const start = range === 0 ? 0 : endOf(range - 1);
			return start + (endOf(range) - start) * (left / count);
		}
		left -= count;
	}
	return endOf(RANGES - 1);
};

export const addCounts = (a: number[], b: number[]): number[] =>
	Array.from({ length: RANGES }, (_, i) => (a[i] ?? 0) + (b[i] ?? 0));
