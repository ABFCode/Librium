import { expect, it, vi } from "vitest";
import { renderHook } from "vitest-browser-react";
import { useCoverDownloads } from "../hooks/useCoverDownloads";

const queries = vi.hoisted(() => [] as (string[] | "skip")[]);
const answer = {};
vi.mock("convex/react", () => ({
	useQuery: (_ref: unknown, args: { bookIds: string[] } | "skip") => {
		queries.push(args === "skip" ? args : args.bookIds);
		return args === "skip" ? undefined : answer;
	},
}));

it("signs missing covers in batches, releases the query, and asks again on replacement", async () => {
	const books = Array.from({ length: 70 }, (_, i) => ({
		_id: String(i),
		coverKey: "cover",
		coverUpdatedAt: 5,
	}));
	const known = { cached: "blob:cached" };
	const input = () =>
		[
			{ _id: "plain" },
			{ _id: "cached", coverKey: "cover" },
			...books,
		] as Parameters<typeof useCoverDownloads>[0];
	let rows = input();
	const { rerender } = await renderHook(() => useCoverDownloads(rows, known));
	const batches = () => queries.filter((q) => q !== "skip");
	await expect.poll(() => batches().flat()).toEqual(books.map((b) => b._id));
	expect(batches().map((group) => group.length)).toEqual([32, 32, 6]);
	expect(queries.at(-1)).toBe("skip");

	books[7] = { ...books[7], coverUpdatedAt: 10 };
	rows = input();
	await rerender();
	await expect.poll(() => batches().at(-1)).toEqual(["7"]);
	expect(queries.at(-1)).toBe("skip");
});
