import type { EpubInput, EpubPayload } from "./epub";

type WorkerResult =
	{ ok: true; payload: EpubPayload } | { ok: false; error: string };

/**
 * Parse an EPUB off the main thread so multi-thousand-chapter imports don't
 * freeze the UI. Environment problems (no module-worker support, worker
 * chunk failed to load) fall back to the synchronous main-thread parse —
 * the worker is an optimization, never a point of failure. A parse error
 * *inside* the worker rejects: the same bytes would fail on any thread.
 */
export function parseEpubOffThread(
	bytes: Uint8Array,
	opts?: Omit<EpubInput, "bytes"> & {
		transfer?: boolean;
		fallbackBytes?: () => Promise<Uint8Array>;
	},
): Promise<EpubPayload> {
	const input = { bytes, known: opts?.known, backupHash: opts?.backupHash };
	let worker: Worker;
	try {
		worker = new Worker(new URL("./parseEpub.worker.ts", import.meta.url), {
			type: "module",
		});
	} catch (err) {
		return mainThreadFallback(input, err);
	}
	return new Promise((resolve, reject) => {
		worker.onmessage = (event: MessageEvent<WorkerResult>) => {
			worker.terminate();
			if (event.data.ok) {
				resolve(event.data.payload);
			} else {
				reject(new Error(event.data.error));
			}
		};
		worker.onerror = (event) => {
			worker.terminate();
			const fallback = opts?.fallbackBytes
				? opts.fallbackBytes()
				: Promise.resolve(bytes);
			fallback
				.then((fallbackInput) =>
					mainThreadFallback({ ...input, bytes: fallbackInput }, event),
				)
				.then(resolve, reject);
		};
		worker.postMessage(input, opts?.transfer ? [bytes.buffer] : []);
	});
}

// The warn marker is asserted against in e2e: a real browser + real Vite must
// never take this path, so its appearance in the console fails the import
// journey. (vitest's browser mode can't run Vite module workers — its module
// interception breaks inside the worker — so unit tests exercise exactly
// this fallback, which is its own coverage.)
async function mainThreadFallback(
	input: EpubInput,
	cause: unknown,
): Promise<EpubPayload> {
	console.warn("[librium] parse worker unavailable, parsing on main thread", {
		cause,
	});
	const { parseEpubForDevice } = await import("./epub");
	return parseEpubForDevice(input);
}
