import { type EpubInput, parseEpubForDevice } from "./epub";

// Module worker: parse an EPUB off the main thread (spine ≥0.4 has no DOM
// dependency). Imports can transfer their input after saving the upload blob.
// The reply transfers its big binary buffers (images/cover).

type WorkerScope = {
	onmessage: ((event: MessageEvent<EpubInput>) => void) | null;
	postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

const scope = self as unknown as WorkerScope;

scope.onmessage = async (event) => {
	// Dedicated worker messages normally have an empty origin. Accept that
	// only inside the worker, and check any supplied origin before parsing.
	if (
		typeof window !== "undefined" ||
		(event.origin !== "" && event.origin !== self.location.origin)
	) {
		return;
	}
	try {
		const payload = await parseEpubForDevice(event.data);
		const transfers = new Set<ArrayBuffer>();
		for (const image of payload.images) {
			transfers.add(image.bytes.buffer);
		}
		if (payload.cover) {
			transfers.add(payload.cover.bytes.buffer);
		}
		scope.postMessage({ ok: true, payload }, [...transfers]);
	} catch (err) {
		scope.postMessage({
			ok: false,
			error: err instanceof Error ? err.message : String(err),
		});
	}
};
