// Files on their way from and to the server. On a phone a connection can die
// without a word, and the browser goes on waiting for it, for minutes or for good.

/** With nothing coming or going for this long, it is dead. */
const STALL_MS = 20_000;
const PAUSES_MS = [1_000, 4_000];

export class ConnectionLostError extends Error {
	constructor() {
		super("The connection was lost. Try again when you're back online.");
		this.name = "ConnectionLostError";
	}
}

const watchStall = (giveUp: () => void) => {
	let timer = setTimeout(giveUp, STALL_MS);
	return {
		moved: () => {
			clearTimeout(timer);
			timer = setTimeout(giveUp, STALL_MS);
		},
		stop: () => clearTimeout(timer),
	};
};

type OnProgress = (loaded: number, total?: number) => void;

const readOnce = async (url: string, onProgress?: OnProgress) => {
	const controller = new AbortController();
	const stall = watchStall(() => controller.abort());
	try {
		// Never a copy from the browser's cache: one that was loaded for an <img>
		// can't be read, and the whole download would fail.
		const response = await fetch(url, {
			cache: "no-store",
			signal: controller.signal,
		});
		if (!response.ok) {
			return { status: response.status };
		}
		stall.moved();
		const type = response.headers.get("content-type") ?? "";
		const total =
			Number(response.headers.get("content-length") ?? 0) || undefined;
		const parts: Uint8Array<ArrayBuffer>[] = [];
		let loaded = 0;
		const reader = response.body?.getReader();
		for (;;) {
			const part = await reader?.read();
			if (!part?.value) {
				break;
			}
			stall.moved();
			parts.push(part.value);
			loaded += part.value.byteLength;
			onProgress?.(loaded, total);
		}
		return { blob: new Blob(parts, { type }) };
	} finally {
		stall.stop();
	}
};

/** Tries again when the connection gets lost, but not when the server refuses. */
export const download = async (
	url: string,
	onProgress?: OnProgress,
	mostTries = PAUSES_MS.length + 1,
): Promise<Blob> => {
	for (let tries = 1; ; tries++) {
		try {
			const { blob, status } = await readOnce(url, onProgress);
			if (blob) {
				return blob;
			}
			throw new Error(`The download failed (${status}).`);
		} catch (error) {
			const isRefused = !(
				error instanceof TypeError || error instanceof DOMException
			);
			if (isRefused) {
				throw error;
			}
			if (tries >= mostTries) {
				throw new ConnectionLostError();
			}
			await new Promise((resolve) => setTimeout(resolve, PAUSES_MS[tries - 1]));
		}
	}
};

/** Not with fetch, which doesn't say whether an upload is still moving. */
export const upload = (url: string, blob: Blob): Promise<void> =>
	new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		const stall = watchStall(() => request.abort());
		request.upload.onprogress = stall.moved;
		request.onload = () =>
			request.status >= 200 && request.status < 300
				? resolve()
				: reject(new Error(`The upload failed (${request.status}).`));
		request.onerror = () => reject(new ConnectionLostError());
		request.onabort = () => reject(new ConnectionLostError());
		request.onloadend = stall.stop;
		request.open("PUT", url);
		if (blob.type) {
			request.setRequestHeader("Content-Type", blob.type);
		}
		request.send(blob);
	});
