import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchRetryingToken } from "../lib/tokenRetry";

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

it("does not retry other requests", async () => {
	fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
	await expect(
		fetchRetryingToken("https://auth.test/api/auth/sign-in/email"),
	).rejects.toThrow("Failed to fetch");
	expect(fetchMock).toHaveBeenCalledTimes(1);
});
