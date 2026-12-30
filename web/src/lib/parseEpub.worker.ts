import { type EpubInput, parseEpubForDevice } from "./epub";

// Module worker: parse an EPUB off the main thread (spine ≥0.4 has no DOM
// dependency). Imports can transfer their input after saving the upload blob.
// The reply transfers its big binary buffers (images/cover).

type WorkerScope = {
	onmessage: ((event: MessageEvent<EpubInput>) => void) | null;
	postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

const scope = self as unknown as WorkerScope;

// This is a DedicatedWorkerGlobalScope, not a Window message listener. Only
// the page that owns this Worker object can reach it; cross-origin windows do
// not receive a reference and worker MessageEvents have no navigable origin.
scope.onmessage = async (event) => {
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
