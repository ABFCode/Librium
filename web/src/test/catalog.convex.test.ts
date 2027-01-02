import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const download = api.catalog.download;
afterEach(() => {
	vi.unstubAllGlobals();
});

it("only fetches catalog editions for a signed-in reader, with a per-account cooldown", async () => {
	const t = convexTest(schema, modules);
	const user = t.withIdentity({ subject: "one" });
	const fetcher = vi.fn(async () => new Response(Uint8Array.of(80, 75, 3, 4)));
	vi.stubGlobal("fetch", fetcher);
	await expect(t.action(download, { id: 84 })).rejects.toThrow();
	for (const id of [0, 1.5, -1, 9999999])
		expect(await user.action(download, { id })).toBe("unavailable");
	expect(fetcher).not.toHaveBeenCalled();
	const bytes = await user.action(download, { id: 84 });
	expect(bytes).toEqual(Uint8Array.of(80, 75, 3, 4).buffer);
	expect(fetcher).toHaveBeenCalledWith(
		"https://mirror.cs.odu.edu/gutenberg-epub/84/pg84-images-3.epub",
		expect.objectContaining({ redirect: "manual" }),
	);
	expect(await user.action(download, { id: 1342 })).toBe("busy");
	expect(fetcher).toHaveBeenCalledTimes(1);
	await t.withIdentity({ subject: "two" }).action(download, { id: 1342 });
	expect(fetcher).toHaveBeenCalledTimes(2);
});

it("drops unexpected, redirected, oversized or broken downloads", async () => {
	const t = convexTest(schema, modules);
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(new Response("not a book"))
		.mockResolvedValueOnce(new Response(null, { status: 302 }))
		.mockResolvedValueOnce(
			new Response(Uint8Array.of(80, 75, 3, 4), {
				headers: { "content-length": "20000000" },
			}),
		)
		.mockRejectedValueOnce(new Error("connection lost"));
	vi.stubGlobal("fetch", fetcher);
	for (let i = 0; i < 2; i++)
		expect(
			await t.withIdentity({ subject: String(i) }).action(download, { id: 84 }),
		).toBe("unavailable");
	expect(fetcher).toHaveBeenCalledTimes(4);
});

it("falls back to the second mirror after an oversized stream with no declared length", async () => {
	const t = convexTest(schema, modules);
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(new Response(new Uint8Array(10 * 1024 * 1024 + 1)))
		.mockResolvedValueOnce(new Response(Uint8Array.of(80, 75, 3, 4)));
	vi.stubGlobal("fetch", fetcher);
	expect(
		await t.withIdentity({ subject: "reader" }).action(download, { id: 84 }),
	).toEqual(Uint8Array.of(80, 75, 3, 4).buffer);
	expect(fetcher.mock.calls[1][0]).toBe(
		"https://gutenberg.pglaf.org/cache/epub/84/pg84-images-3.epub",
	);
});

it("limits daily attempts and resets the counter on a new UTC day", async () => {
	const t = convexTest(schema, modules);
	const reader = t.withIdentity({ subject: "reader" });
	expect(await reader.mutation(api.catalog.authorize, { id: 84 })).toBe(1);
	await t.run(async (ctx) => {
		const row = await ctx.db.query("catalogDownloads").unique();
		if (!row) throw Error("Missing download counter");
		await ctx.db.patch("catalogDownloads", row._id, { last: 0, count: 100 });
	});
	expect(await reader.mutation(api.catalog.authorize, { id: 84 })).toBe(
		"limit",
	);
	await t.run(async (ctx) => {
		const row = await ctx.db.query("catalogDownloads").unique();
		if (row)
			await ctx.db.patch("catalogDownloads", row._id, { day: row.day - 1 });
	});
	expect(await reader.mutation(api.catalog.authorize, { id: 84 })).toBe(1);
});
