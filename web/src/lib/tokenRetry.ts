const TOKEN_RETRY_MS = 5_000;
// On a phone a connection can die without a word, above all after the screen
// was off, and a request on it is then never answered nor refused.
const GIVE_UP_MS = 10_000;
// Someone waits for these with a button they pressed. Trying a sign-in again is
// up to them.
const LONGEST_MS = 25_000;

/** Whether Convex is waiting for its access token, to tell what is stuck. */
export const tokenRequest = { isWaiting: false };

/** One try, with its whole answer, or an error once it has taken too long. */
const fetchInTime = async (
	input: RequestInfo | URL,
	init?: RequestInit,
	limit = GIVE_UP_MS,
): Promise<Response> => {
	const controller = new AbortController();
	const stop = () => controller.abort(init?.signal?.reason);
	if (init?.signal?.aborted) {
		stop();
	}
	init?.signal?.addEventListener("abort", stop);
	const timer = setTimeout(
		() => controller.abort(new DOMException("No answer", "TimeoutError")),
		limit,
	);
	try {
		const response = await fetch(input, { ...init, signal: controller.signal });
		// The body can get stuck as well.
		const body = await response.blob();
		return new Response(body.size > 0 ? body : null, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		});
	} finally {
		clearTimeout(timer);
		init?.signal?.removeEventListener("abort", stop);
	}
};

// Browsers send all requests to a server over one line, also after that has died,
// and Firefox only notices after a minute. Until then trying again uses the dead
// one, and so does loading the page again. Convex has a second address, though,
// and the first request to that opens a line of its own.
const HEDGE_MS = 3_000;
const DEAD_MS = 70_000;
let deadUntil = 0;

const isTimeout = (error: unknown) =>
	error instanceof DOMException && error.name === "TimeoutError";

type Answer = { status: number; body: string; setCookie: string | null };

const askOtherAddress = async (
	path: string,
	init: RequestInit | undefined,
	signal: AbortSignal,
): Promise<Response> => {
	const cookie = new Headers(init?.headers).get("better-auth-cookie") ?? "";
	const response = await fetchInTime(
		`${import.meta.env.VITE_CONVEX_URL}/api/action`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				path: "authLine:ask",
				args: { path, cookie },
				format: "json",
			}),
			signal,
		},
	);
	const { value } = (await response.json()) as { value?: Answer };
	if (!value) {
		throw new Error("No answer from the other address");
	}
	const headers = new Headers({ "content-type": "application/json" });
	if (value.setCookie) {
		headers.set("set-better-auth-cookie", value.setCookie);
	}
	return new Response(value.body, { status: value.status, headers });
};

/** Asks the other address as well when there is no answer soon. */
const fetchEitherWay = (
	input: RequestInfo | URL,
	init: RequestInit | undefined,
	path: "/get-session" | "/convex/token",
): Promise<Response> =>
	new Promise((resolve, reject) => {
		const loser = new AbortController();
		const { signal } = loser;
		init?.signal?.addEventListener("abort", () =>
			loser.abort(init.signal?.reason),
		);
		let second: Promise<void> | undefined;
		const answered = (response: Response) => {
			clearTimeout(timer);
			resolve(response);
			loser.abort();
		};
		const timer = setTimeout(
			() => {
				second = askOtherAddress(path, init, signal).then((response) => {
					deadUntil = Date.now() + DEAD_MS;
					answered(response);
				});
				second.catch(() => {});
			},
			Date.now() < deadUntil ? 0 : HEDGE_MS,
		);
		fetchInTime(input, { ...init, signal }).then(
			(response) => {
				deadUntil = 0;
				answered(response);
			},
			(error: unknown) => {
				if (isTimeout(error) && second) {
					second.catch(() => reject(error));
				} else {
					// Offline, or not wanted any more.
					clearTimeout(timer);
					reject(error);
				}
			},
		);
	});

// Convex asks for its access token once per session. If that request is lost to
// a bad connection it reports "signed out" and never asks again, so sync stays
// off until a reload. Keep trying until the server answers; Convex reports
// "loading" meanwhile, which RequireAuth already handles. The session check gets
// one try, because RequireAuth repeats it after an error. So does every other auth
// request, and says what went wrong in words for whoever is waiting.
export const fetchRetryingToken = async (
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> => {
	const url = input instanceof Request ? input.url : String(input);
	const { pathname } = new URL(url, window.location.href);
	if (pathname.endsWith("/get-session")) {
		return fetchEitherWay(input, init, "/get-session");
	}
	if (!pathname.endsWith("/convex/token")) {
		return fetchInTime(input, init, LONGEST_MS).catch((error: unknown) => {
			throw new Error(
				"Librium's server didn't answer. Check your connection and try again.",
				{ cause: error },
			);
		});
	}
	tokenRequest.isWaiting = true;
	try {
		for (;;) {
			try {
				const response = await fetchEitherWay(input, init, "/convex/token");
				if (response.status < 500) {
					return response;
				}
			} catch (error) {
				if (init?.signal?.aborted) {
					throw error;
				}
			}
			await new Promise((resolve) => setTimeout(resolve, TOKEN_RETRY_MS));
		}
	} finally {
		tokenRequest.isWaiting = false;
	}
};
