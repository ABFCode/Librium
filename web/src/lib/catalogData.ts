// Decode before storing. A temporary error page or damaged cache entry must
// never trap the catalog in an error state, even on an offline-capable build.
export async function readCatalog<T>(
	url: string,
	name: string,
	limit: number,
): Promise<T> {
	const cache =
		import.meta.env.PROD && "caches" in globalThis
			? await caches.open(name).catch(() => undefined)
			: undefined;
	async function decode(response: Response) {
		if (!response.ok || !response.body) throw new Error("Catalog unavailable");
		const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
		return await new Response(stream).json();
	}
	const hit = await cache?.match(url).catch(() => undefined);
	if (hit) {
		try {
			return await decode(hit);
		} catch {
			await cache?.delete(url).catch(() => {});
		}
	}
	const response = await fetch(url, { cache: "reload" });
	const copy = cache ? response.clone() : undefined;
	const data = await decode(response);
	if (cache && copy) {
		try {
			await cache.put(url, copy);
			const keys = await cache.keys();
			for (const old of keys.slice(0, Math.max(0, keys.length - limit)))
				await cache.delete(old);
		} catch {
			/* Storage full or unavailable. Searching online still works. */
		}
	}
	return data;
}
