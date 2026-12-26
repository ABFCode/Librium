import { useRef } from "react";
import { renewSilentLine } from "../lib/promptWebSocket";
import { SyncPushQueue } from "../lib/syncPushQueue";

// One serialized push queue per hook instance (see SyncPushQueue for the
// stall/abandonment contract). onStallAbandon should be the stable retry()
// from useSyncWakeSignal: when the stall timer abandons a wedged pass, the
// armed wake re-runs the push effect so a fresh pass follows even if no edit
// or browser event ever fires.
export function useSyncPushQueue(onStallAbandon: () => void): SyncPushQueue {
	const queueRef = useRef<SyncPushQueue | null>(null);
	queueRef.current ??= new SyncPushQueue(undefined, () => {
		// No answer to a small change, and nothing else either.
		renewSilentLine(14_000);
		onStallAbandon();
	});
	return queueRef.current;
}
