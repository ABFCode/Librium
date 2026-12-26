const FIRST_MS = 10_000;
const MOST_MS = 40_000;

/**
 * How long to wait for an answer before trying again. Twice as long after each try
 * in vain: the connection may not be dead but slow, and giving up on it at the
 * same moment each time would never get through.
 */
export const makePatience = () => {
	let ms = FIRST_MS;
	return {
		ms: () => ms,
		lost: () => {
			ms = Math.min(MOST_MS, ms * 2);
		},
		answered: () => {
			ms = FIRST_MS;
		},
	};
};
