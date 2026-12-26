import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchRetryingToken, tokenRequest } from "../lib/tokenRetry";

const TOKEN_URL = "https://auth.test/api/auth/convex/token";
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

it("gives up on a session check that never answers, so it can be repeated", async () => {
	fetchMock.mockImplementation(neverAnswers);
	const result = fetchRetryingToken("https://auth.test/api/auth/get-session");
	const outcome = expect(result).rejects.toThrow("No answer");
	await vi.advanceTimersByTimeAsync(10_000);
	await outcome;
	expect(fetchMock).toHaveBeenCalledTimes(1);
});
