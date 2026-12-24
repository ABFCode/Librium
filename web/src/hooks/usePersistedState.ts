import { useCallback, useState } from "react";

/** State remembered on this device. Anything unexpected in storage is ignored. */
export const usePersistedState = <Value extends string>(
	key: string,
	initial: Value,
	isValid: (value: string | null) => value is Value,
): [Value, (value: Value) => void] => {
	const [value, setValue] = useState<Value>(() => {
		try {
			const saved = localStorage.getItem(key);
			return isValid(saved) ? saved : initial;
		} catch {
			return initial;
		}
	});
	const change = useCallback(
		(next: Value) => {
			setValue(next);
			try {
				localStorage.setItem(key, next);
			} catch {
				// Storage unavailable: it lasts until the page closes.
			}
		},
		[key],
	);
	return [value, change];
};
