import { afterEach, beforeEach, expect, it, vi } from "vitest";

const TOKEN_URL = "https://auth.test/api/auth/convex/token";
const fetchMock = vi.fn<typeof fetch>();
const { askOnNewLine } = vi.hoisted(() => ({ askOnNewLine: vi.fn() }));
vi.mock("../lib/newLine", () => ({ askOnNewLine }));

// Anew for each test, because it remembers how the last tries went.
let fetchRetryingToken: typeof import("../lib/tokenRetry").fetchRetryingToken;
let tokenRequest: typeof import("../lib/tokenRetry").tokenRequest;

beforeEach(async () => {
	vi.resetModules();
	({ fetchRetryingToken, tokenRequest } = await import("../lib/tokenRetry"));
	vi.useFakeTimers();
	fetchMock.mockReset();
	askOnNewLine.mockReset();
	askOnNewLine.mockRejectedValue(new Error("Nothing there either"));
	vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("keeps asking for the token until the server answers", async () => {
	fetchMock
		.mockRejectedValueOnce(new TypeError("Failed to fetch"))
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
		.mockResolvedValueOnce(new Response("{}", { status: 200 }));
	const result = fetchRetryingToken(TOKEN_URL);
	await vi.advanceTimersByTimeAsync(10_000);
	expect((await result).status).toBe(200);
	expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("accepts a refusal as an answer", async () => {
	fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
	expect((await fetchRetryingToken(TOKEN_URL)).status).toBe(401);
	expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("tries other requests once, and says what went wrong", async () => {
	fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
	await expect(
		fetchRetryingToken("https://auth.test/api/auth/sign-in/email"),
	).rejects.toThrow("Librium's server didn't answer.");
	expect(fetchMock).toHaveBeenCalledTimes(1);
	fetchMock.mockImplementation(neverAnswers);
	const result = fetchRetryingToken("https://auth.test/api/auth/sign-in/email");
	const outcome = expect(result).rejects.toThrow("Check your connection");
	await vi.advanceTimersByTimeAsync(25_000);
	await outcome;
});

// What a dead connection on a phone does: neither an answer nor an error.
const neverAnswers = (_input: RequestInfo | URL, init?: RequestInit) =>
	new Promise<Response>((_resolve, reject) => {
		init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
	});

it("asks for the token again when nothing comes back", async () => {
	fetchMock
		.mockImplementationOnce(neverAnswers)
		.mockResolvedValueOnce(new Response("{}", { status: 200 }));
	const result = fetchRetryingToken(TOKEN_URL);
	expect(tokenRequest.isWaiting).toBe(true);
	await vi.advanceTimersByTimeAsync(16_000);
	expect(await (await result).text()).toBe("{}");
	expect(tokenRequest.isWaiting).toBe(false);
});

it("waits longer each time, for a line that is only slow", async () => {
	// Takes 35 seconds, whoever asks.
	fetchMock.mockImplementation(
		(_input, init) =>
			new Promise((resolve, reject) => {
				setTimeout(() => resolve(new Response("{}")), 35_000);
				init?.signal?.addEventListener("abort", () =>
					reject(init.signal?.reason),
				);
			}),
	);
	const result = fetchRetryingToken(TOKEN_URL);
	// 10 and 20 in vain, with 5 after each, and then 35.
	await vi.advanceTimersByTimeAsync(76_000);
	expect((await result).status).toBe(200);
	expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("gives up on a session check that never answers, so it can be repeated", async () => {
	fetchMock.mockImplementation(neverAnswers);
	const result = fetchRetryingToken("https://auth.test/api/auth/get-session");
	const outcome = expect(result).rejects.toThrow("No answer");
	await vi.advanceTimersByTimeAsync(10_000);
	await outcome;
	expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("asks on a new line when the usual one says nothing", async () => {
	fetchMock.mockImplementation(neverAnswers);
	askOnNewLine.mockResolvedValue({
		status: 200,
		body: '{"token":"t"}',
		setCookie: "a=b",
	});
	const result = fetchRetryingToken(TOKEN_URL, {
		headers: { "Better-Auth-Cookie": "session=1" },
	});
	await vi.advanceTimersByTimeAsync(3_000);
	const response = await result;
	expect(await response.json()).toEqual({ token: "t" });
	expect(response.headers.get("set-better-auth-cookie")).toBe("a=b");
	expect(askOnNewLine).toHaveBeenCalledWith("/convex/token", "session=1");
	// The one that is dead is let go.
	expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);

	// For the next minute both are asked at once.
	const next = fetchRetryingToken("https://auth.test/api/auth/get-session");
	await vi.advanceTimersByTimeAsync(1);
	expect((await next).status).toBe(200);
	expect(askOnNewLine).toHaveBeenLastCalledWith("/get-session", "");
});

it("leaves it at the usual line when that answers, or is offline", async () => {
	fetchMock.mockResolvedValue(new Response("{}"));
	const url = "https://auth.test/api/auth/get-session";
	await fetchRetryingToken(url);
	fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
	await expect(fetchRetryingToken(url)).rejects.toThrow("Failed to fetch");
	await vi.advanceTimersByTimeAsync(5_000);
	expect(askOnNewLine).not.toHaveBeenCalled();
});
