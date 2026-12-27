// Stands in for "convex/react" on a simulated device. Same rules as the real
// one: all queries change at the same moment, and a mutation is only answered
// after they show what it did.
import { type FunctionReference, getFunctionName } from "convex/server";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import type { Line } from "./world";

declare const simLine: Line;

type AnyFunction = FunctionReference<"query" | "mutation" | "action">;

export const useConvexAuth = () => {
	const isAuthenticated = useSyncExternalStore(
		simLine.listen,
		() => simLine.isSignedIn,
	);
	return { isAuthenticated, isLoading: !isAuthenticated };
};

export const useQuery = (query: AnyFunction, args: object | "skip" = {}) => {
	const name = getFunctionName(query);
	const key = args === "skip" ? null : JSON.stringify(args);
	useEffect(
		() => (key === null ? undefined : simLine.watch(name, key)),
		[name, key],
	);
	return useSyncExternalStore(simLine.listen, () =>
		key === null ? undefined : simLine.answer(name, key),
	);
};

export const useMutation = (mutation: AnyFunction) => {
	const name = getFunctionName(mutation);
	return useCallback((args: object = {}) => simLine.send(name, args), [name]);
};
export const useAction = useMutation;
export const useConvex = () => useMemo(() => ({}), []);
