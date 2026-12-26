const TOKEN_RETRY_MS = 5_000;
// On a phone a connection can die without a word, above all after the screen
// was off, and a request on it is then never answered nor refused.
const GIVE_UP_MS = 10_000;

/** Whether Convex is waiting for its access token, to tell what is stuck. */
export const tokenRequest = { isWaiting: false };

/** One try, with its whole answer, or an error once it has taken too long. */
const fetchInTime = async (
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> => {
	const controller = new AbortController();
	const stop = () => controller.abort(init?.signal?.reason);
	if (init?.signal?.aborted) {
		stop();
	}
	init?.signal?.addEventListener("abort", stop);
	const timer = setTimeout(
		() => controller.abort(new DOMException("No answer", "TimeoutError")),
		GIVE_UP_MS,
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

// Convex asks for its access token once per session. If that request is lost to
// a bad connection it reports "signed out" and never asks again, so sync stays
// off until a reload. Keep trying until the server answers; Convex reports
// "loading" meanwhile, which RequireAuth already handles. The session check gets
// one try, because RequireAuth repeats it after an error. Every other auth
// request goes through unchanged.
export const fetchRetryingToken = async (
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> => {
	const url = input instanceof Request ? input.url : String(input);
	const { pathname } = new URL(url, window.location.href);
	if (pathname.endsWith("/get-session")) {
		return fetchInTime(input, init);
	}
	if (!pathname.endsWith("/convex/token")) {
		return fetch(input, init);
	}
	tokenRequest.isWaiting = true;
	try {
		for (;;) {
			try {
				const response = await fetchInTime(input, init);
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
