const TOKEN_RETRY_MS = 5_000;

// Convex asks for its access token once per session. If that request is lost to
// a bad connection it reports "signed out" and never asks again, so sync stays
// off until a reload. Keep trying until the server answers; Convex reports
// "loading" meanwhile, which RequireAuth already handles. Every other auth
// request goes through unchanged.
export const fetchRetryingToken = async (
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> => {
	const url = input instanceof Request ? input.url : String(input);
	if (!new URL(url, window.location.href).pathname.endsWith("/convex/token")) {
		return fetch(input, init);
	}
	for (;;) {
		try {
			const response = await fetch(input, init);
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
};
