export const DAY_MS = 24 * 60 * 60 * 1000;

export const formatDate = (time: number): string =>
	new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });

const startOfDay = (time: number): number =>
	new Date(time).setHours(0, 0, 0, 0);

/** Whole calendar days before today, by this device's clock. */
export const daysAgo = (time: number): number =>
	Math.round((startOfDay(Date.now()) - startOfDay(time)) / DAY_MS);

export const isThisYear = (time: number): boolean =>
	new Date(time).getFullYear() === new Date().getFullYear();

/** Short enough to scan down a list: "5 min ago", "Yesterday", "Dec 3". */
export const formatAgo = (time: number): string => {
	const minutes = Math.floor((Date.now() - time) / 60_000);
	if (minutes < 1) {
		return "Just now";
	}
	if (minutes < 60) {
		return `${minutes} min ago`;
	}
	const days = daysAgo(time);
	if (days === 0) {
		return `${Math.floor(minutes / 60)} h ago`;
	}
	if (days === 1) {
		return "Yesterday";
	}
	if (days < 7) {
		return `${days} days ago`;
	}
	return isThisYear(time)
		? new Date(time).toLocaleDateString(undefined, {
				month: "short",
				day: "numeric",
			})
		: formatDate(time);
};
