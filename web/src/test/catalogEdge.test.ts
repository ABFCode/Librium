import { afterEach, expect, it, vi } from "vitest";
import { onRequestPost } from "../../functions/api/catalog";

const env = {
	VITE_CONVEX_URL: "https://test-deployment.convex.cloud",
	VITE_CATALOG_EDGE: "true",
};
function get(token = "") {
	return onRequestPost({
		env,
		request: new Request("https://reader.example/api/catalog?id=84", {
			method: "POST",
			headers: token ? { Authorization: `Bearer ${token}` } : {},
		}),
		waitUntil: () => {},
	});
}
afterEach(() => vi.unstubAllGlobals());
it("requires a fresh authorization even for cached copies and shares only the public bytes", async () => {
	const storage = new Map<string, Response>();
	const match = vi.fn(async (key: Request) => storage.get(key.url)?.clone());
	const put = vi.fn(async (key: Request, value: Response) => {
		storage.set(key.url, value);
	});
	vi.stubGlobal("caches", { default: { match, put } });
	const book = new Uint8Array([80, 75, 3, 4, 1]);
	const allowed = () => Response.json({ status: "success", value: 1 });
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(allowed())
		.mockResolvedValueOnce(new Response(book))
		.mockResolvedValueOnce(Response.json({ status: "success", value: "busy" }))
		.mockResolvedValueOnce(allowed());
	vi.stubGlobal("fetch", fetcher);
	expect((await get()).status).toBe(401);
	expect(fetcher).not.toHaveBeenCalled();
	const response = await get("first");
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toContain("no-store");
	expect(await response.arrayBuffer()).toEqual(book.buffer);
	expect((await get("first")).status).toBe(429);
	expect(await (await get("second")).arrayBuffer()).toEqual(book.buffer);
	expect(put).toHaveBeenCalledTimes(1);
	expect(match).toHaveBeenCalledTimes(2);
	expect(put.mock.calls[0][0].headers.has("authorization")).toBe(false);
	expect(put.mock.calls[0][0].url).toBe(
		"https://reader.example/api/catalog?id=84&format=1",
	);
	expect(fetcher.mock.calls[1][1].headers).toBeUndefined();
	expect(fetcher).toHaveBeenCalledTimes(4);
});
