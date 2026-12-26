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

const isOther = (input: RequestInfo | URL) =>
	String(input).endsWith("/api/action");

it("asks for the token again when nothing comes back", async () => {
	let asked = 0;
	fetchMock.mockImplementation((input, init) => {
		asked += isOther(input) ? 0 : 1;
		return isOther(input) || asked === 1
			? neverAnswers(input, init)
			: Promise.resolve(new Response("{}"));
	});
	const result = fetchRetryingToken(TOKEN_URL);
	expect(tokenRequest.isWaiting).toBe(true);
	await vi.advanceTimersByTimeAsync(19_000);
	expect(await (await result).text()).toBe("{}");
	expect(tokenRequest.isWaiting).toBe(false);
});

it("gives up on a session check that never answers, so it can be repeated", async () => {
	fetchMock.mockImplementation(neverAnswers);
	const result = fetchRetryingToken("https://auth.test/api/auth/get-session");
	const outcome = expect(result).rejects.toThrow("No answer");
	await vi.advanceTimersByTimeAsync(13_000);
	await outcome;
	expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("asks the other address when the usual one says nothing", async () => {
	const value = { status: 200, body: '{"token":"t"}', setCookie: "a=b" };
	fetchMock.mockImplementation((input, init) =>
		isOther(input)
			? Promise.resolve(new Response(JSON.stringify({ value })))
			: neverAnswers(input, init),
	);
	const result = fetchRetryingToken(TOKEN_URL, {
		headers: { "Better-Auth-Cookie": "session=1" },
	});
	await vi.advanceTimersByTimeAsync(3_000);
	const response = await result;
	expect(await response.json()).toEqual({ token: "t" });
	expect(response.headers.get("set-better-auth-cookie")).toBe("a=b");
	const [[, usual], [, asked]] = fetchMock.mock.calls;
	expect(JSON.parse(String(asked?.body))).toMatchObject({
		path: "authLine:ask",
		args: { path: "/convex/token", cookie: "session=1" },
	});
	// The one that is dead is let go.
	expect(usual?.signal?.aborted).toBe(true);

	// For the next minute both are asked at once.
	fetchMock.mockClear();
	const next = fetchRetryingToken("https://auth.test/api/auth/get-session");
	await vi.advanceTimersByTimeAsync(1);
	expect((await next).status).toBe(200);
	expect(fetchMock).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(80_000);
});

it("leaves it at the usual address when that answers, or is offline", async () => {
	fetchMock.mockResolvedValue(new Response("{}"));
	const url = "https://auth.test/api/auth/get-session";
	await fetchRetryingToken(url);
	fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
	await expect(fetchRetryingToken(url)).rejects.toThrow("Failed to fetch");
	await vi.advanceTimersByTimeAsync(5_000);
	expect(fetchMock.mock.calls.some(([input]) => isOther(input))).toBe(false);
});
