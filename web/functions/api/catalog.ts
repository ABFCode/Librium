import { ConvexHttpClient } from "convex/browser";
import { fetchEdition } from "../../catalog/download";
import { api } from "../../convex/_generated/api";

type Context = {
	request: Request;
	env: { VITE_CONVEX_URL?: string; VITE_CATALOG_EDGE?: string };
	waitUntil: (work: Promise<unknown>) => void;
};

// Pages only caches public mirror bytes. Never put a cookie, token or user
// identifier in the key or a cached response. Charge hits to the same quota.
export async function onRequestPost({ request, env, waitUntil }: Context) {
	const endpoint = env.VITE_CONVEX_URL;
	if (
		env.VITE_CATALOG_EDGE !== "true" ||
		!endpoint ||
		!/^https:\/\/[a-z0-9-]+\.convex\.cloud$/.test(endpoint)
	)
		return new Response(null, { status: 503 });
	const token = request.headers
		.get("Authorization")
		?.match(/^Bearer (\S+)$/)?.[1];
	if (!token) return new Response(null, { status: 401 });
	const url = new URL(request.url);
	const id = Number(url.searchParams.get("id"));
	if (!Number.isSafeInteger(id) || id <= 0)
		return new Response(null, { status: 400 });
	const client = new ConvexHttpClient(endpoint);
	client.setAuth(token);
	const format = await client
		.mutation(api.catalog.authorize, { id })
		.catch(() => null);
	if (format === null) return new Response(null, { status: 503 });
	if (format === "busy" || format === "limit")
		return new Response(format, { status: 429 });
	if (format === "unavailable") return new Response(null, { status: 404 });
	const cache = (caches as CacheStorage & { default?: Cache }).default;
	const key = new Request(
		`${url.origin}/api/catalog?id=${id}&format=${format}`,
	);
	const hit = await cache?.match(key).catch(() => undefined);
	const type = "application/epub+zip";
	const bytes = hit?.body ?? (await fetchEdition(id, format));
	if (bytes === "unavailable") return new Response(null, { status: 502 });
	if (cache && !hit)
		waitUntil(
			cache
				.put(
					key,
					new Response(bytes, {
						headers: {
							"Content-Type": type,
							"Cache-Control": "public, max-age=86400",
						},
					}),
				)
				.catch(() => {}),
		);
	return new Response(bytes, {
		headers: { "Content-Type": type, "Cache-Control": "private, no-store" },
	});
}
