import { useConvex } from "convex/react";
import { useLiveQuery } from "dexie-react-hooks";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { db } from "../lib/db";
import { importQueue } from "../lib/importQueue";
import { ConnectionLostError } from "../lib/transfer";
import { uploadBookAsset } from "../lib/uploadBookAsset";

const RETRY_MS = 60_000;

export function usePendingUploadSync(canSync: boolean) {
	const syncDb = db;
	const convex = useConvex();
	const staged = useLiveQuery(() => syncDb.pendingUploads.toArray(), []);
	const importing = useSyncExternalStore(
		importQueue.subscribe,
		importQueue.getItems,
	);
	// A book still being added is backed up by the import itself.
	const pending = useMemo(
		() =>
			importing &&
			staged?.filter((row) => !importQueue.isImporting(row.bookId)),
		[staged, importing],
	);
	const attemptedRef = useRef(new Set<string>());
	const runningRef = useRef(false);
	const [isRetrying, setIsRetrying] = useState(false);
	const [lastError, setLastError] = useState<string | null>(null);
	// Not refused, only not finished.
	const [wasLost, setWasLost] = useState(false);

	const run = useCallback(
		async (force = false) => {
			if (!canSync || !pending || runningRef.current) {
				return;
			}
			if (force) {
				attemptedRef.current.clear();
			}
			const targets = pending.filter(
				(row) => !attemptedRef.current.has(row.bookId),
			);
			if (targets.length === 0) {
				return;
			}
			runningRef.current = true;
			setIsRetrying(true);
			setLastError(null);
			setWasLost(false);
			try {
				for (const row of targets) {
					attemptedRef.current.add(row.bookId);
					try {
						await uploadBookAsset(convex, row.bookId, "epub", row.blob);
						await syncDb.pendingUploads.delete(row.bookId);
					} catch (error) {
						const message =
							error instanceof Error ? error.message : "Cloud backup failed";
						await syncDb.pendingUploads.update(row.bookId, {
							lastError: message,
							updatedAt: Date.now(),
						});
						setLastError(message);
						setWasLost(error instanceof ConnectionLostError);
					}
				}
			} finally {
				runningRef.current = false;
				setIsRetrying(false);
			}
		},
		[canSync, convex, pending],
	);

	// One attempt when a pending row first appears in this mounted library.
	useEffect(() => {
		void run();
	}, [run]);

	// And one now and then: bad Wi-Fi gets better without telling anyone.
	useEffect(() => {
		if (!wasLost || isRetrying) {
			return;
		}
		const timer = window.setTimeout(() => void run(true), RETRY_MS);
		return () => window.clearTimeout(timer);
	}, [wasLost, isRetrying, run]);

	// A real network transition is a fresh opportunity, independent of React
	// query emissions (which may stay authenticated while the socket reconnects).
	useEffect(() => {
		const handleOnline = () => void run(true);
		window.addEventListener("online", handleOnline);
		return () => window.removeEventListener("online", handleOnline);
	}, [run]);

	return {
		pendingCount: pending?.length ?? 0,
		isRetrying,
		lastError,
		retryAll: () => run(true),
	};
}
