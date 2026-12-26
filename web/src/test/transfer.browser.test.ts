import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionLostError, download, upload } from "../lib/transfer";

const URL_ = "https://files.test/book.epub";
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
	vi.useFakeTimers();
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Sends some of the file, a part every few seconds, and then nothing more. */
const slowly =
	(parts: string[], seconds: number, isWhole: boolean) =>
	async (_input: RequestInfo | URL, init?: RequestInit) =>
		new Response(
			new ReadableStream({
				async start(controller) {
					init?.signal?.addEventListener("abort", () =>
						controller.error(new DOMException("Aborted", "AbortError")),
					);
					for (const part of parts) {
						await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
						controller.enqueue(new TextEncoder().encode(part));
					}
					if (isWhole) {
						controller.close();
					}
				},
			}),
			{ headers: { "content-type": "image/png", "content-length": "6" } },
		);

it("waits for a slow download as long as it is moving", async () => {
	fetchMock.mockImplementation(slowly(["ab", "cd", "ef"], 15, true));
	const progress = vi.fn();
	const result = download(URL_, progress);
	await vi.advanceTimersByTimeAsync(46_000);
	const file = await result;
	expect(await file.text()).toBe("abcdef");
	expect(file.type).toBe("image/png");
	expect(progress).toHaveBeenLastCalledWith(6, 6);
	expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("starts again when a download stands still", async () => {
	fetchMock
		.mockImplementationOnce(slowly(["ab"], 1, false))
		.mockRejectedValueOnce(new TypeError("Failed to fetch"))
		.mockImplementationOnce(slowly(["abcdef"], 1, true));
	const result = download(URL_);
	await vi.advanceTimersByTimeAsync(30_000);
	expect(await (await result).text()).toBe("abcdef");
	expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("gives up after three tries, and at once when the server refuses", async () => {
	fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
	const lost = expect(download(URL_)).rejects.toBeInstanceOf(
		ConnectionLostError,
	);
	await vi.advanceTimersByTimeAsync(6_000);
	await lost;
	expect(fetchMock).toHaveBeenCalledTimes(3);
	fetchMock.mockClear();
	fetchMock.mockResolvedValue(new Response(null, { status: 403 }));
	await expect(download(URL_)).rejects.toThrow("The download failed (403).");
	expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("gives up on an upload that stands still", async () => {
	const requests: FakeRequest[] = [];
	class FakeRequest {
		upload: { onprogress?: () => void } = {};
		status = 0;
		headers: Record<string, string> = {};
		onload?: () => void;
		onabort?: () => void;
		onloadend?: () => void;
		constructor() {
			requests.push(this);
		}
		open() {}
		send() {}
		setRequestHeader(name: string, value: string) {
			this.headers[name] = value;
		}
		abort() {
			this.onabort?.();
			this.onloadend?.();
		}
	}
	vi.stubGlobal("XMLHttpRequest", FakeRequest);
	const file = new Blob(["book"], { type: "application/epub+zip" });

	const lost = expect(upload(URL_, file)).rejects.toBeInstanceOf(
		ConnectionLostError,
	);
	await vi.advanceTimersByTimeAsync(15_000);
	requests[0].upload.onprogress?.();
	await vi.advanceTimersByTimeAsync(15_000);
	const stillGoing = vi.fn();
	void lost.then(stillGoing);
	await Promise.resolve();
	expect(stillGoing).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(5_000);
	await lost;

	const done = upload(URL_, file);
	expect(requests[1].headers).toEqual({
		"Content-Type": "application/epub+zip",
	});
	requests[1].status = 200;
	requests[1].onload?.();
	await done;
});
