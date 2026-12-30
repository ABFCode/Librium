import type { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { unzipSync, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { sha256Hex } from "../lib/contentHash";
import { db, PARSER_VERSION, saveImportedBook } from "../lib/db";
import { makeImporter } from "../lib/importBook";
import { seedBookFromR2 } from "../lib/seedBook";
import { unlistedBook } from "./listedBook";

afterEach(() => db.delete().then(() => db.open()));

/** A server with this book, which had that many sections when it was added. */
const serverWith = (
	bytes: Uint8Array<ArrayBuffer>,
	sectionCount?: number,
	contentHash?: string,
) => {
	const url = URL.createObjectURL(new Blob([bytes]));
	const mutation = vi.fn(async () => null);
	const query = async (name: Parameters<typeof getFunctionName>[0]) =>
		getFunctionName(name) === "books:getEpubUrl"
			? url
			: { sectionCount, contentHash };
	return {
		mutation,
		convex: { query, mutation } as unknown as ConvexReactClient,
	};
};

it("only restores a book missing a page if the original upload matches", async () => {
	const full = unlistedBook();
	const files = unzipSync(full);
	delete files["b.xhtml"];
	const bytes = zipSync(files) as Uint8Array<ArrayBuffer>;
	for (const hash of [undefined, await sha256Hex(full)]) {
		const { convex, mutation } = serverWith(bytes, 3, hash);
		await expect(seedBookFromR2(convex, "b1")).rejects.toThrow("missing pages");
		expect(mutation).not.toHaveBeenCalled();
		expect(await db.books.get("b1")).toBeUndefined();
	}

	const { convex } = serverWith(bytes, 3, await sha256Hex(bytes));
	await seedBookFromR2(convex, "b1");
	expect(await db.books.get("b1")).toMatchObject({ title: "Chapters" });
});

it("reads a book again without moving its places to other sections", async () => {
	const bytes = unlistedBook() as Uint8Array<ArrayBuffer>;
	const { convex, mutation } = serverWith(bytes, 3);
	await saveImportedBook({
		bookId: "b1",
		title: "Old",
		sections: [0, 1, 2].map((orderIndex) => ({
			orderIndex,
			title: `Section ${orderIndex + 1}`,
			depth: 0,
			blocks: [],
		})),
		images: [],
	});
	await db.books.update("b1", { parserVersion: "0.21.0+3" });
	await seedBookFromR2(convex, "b1");
	expect(await db.books.get("b1")).toMatchObject({
		title: "Old",
		sectionCount: 3,
		parserVersion: PARSER_VERSION,
	});
	expect(await db.sections.where("bookId").equals("b1").count()).toBe(3);
	expect(mutation).toHaveBeenCalledWith(expect.anything(), {
		bookId: "b1",
		sectionCount: 3,
	});
});

it("keeps the sections of a book whose file is added again", async () => {
	const { convex } = serverWith(unlistedBook() as Uint8Array<ArrayBuffer>, 3);
	const add = makeImporter({
		convex,
		registerImport: vi.fn(async () => ({
			bookId: "b1",
			alreadyAttached: true,
		})) as never,
		database: db,
	});
	await add(
		new File([unlistedBook() as Uint8Array<ArrayBuffer>], "again.epub"),
		() => {},
	);
	expect((await db.books.get("b1"))?.sectionCount).toBe(3);
	expect(await db.sections.where("bookId").equals("b1").count()).toBe(3);
});

it("has the chapters that are found now if nobody counted before", async () => {
	const { convex } = serverWith(unlistedBook() as Uint8Array<ArrayBuffer>);
	await seedBookFromR2(convex, "b1");
	expect((await db.books.get("b1"))?.sectionCount).toBeGreaterThan(6);
});

it("uses the reader's metadata and signed URL without blocking on a count update", async () => {
	const url = URL.createObjectURL(
		new Blob([unlistedBook() as Uint8Array<ArrayBuffer>]),
	);
	const query = vi.fn();
	let release = () => {};
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	const mutation = vi.fn(() => pending);
	try {
		const saving = seedBookFromR2(
			{ query, mutation } as unknown as ConvexReactClient,
			"b1",
			{
				saved: {},
				url: Promise.resolve(url),
			},
		);
		await expect
			.poll(() => db.books.get("b1"))
			.toMatchObject({ title: "Chapters" });
		expect(query).not.toHaveBeenCalled();
		expect(mutation).toHaveBeenCalledOnce();
		release();
		await saving;
	} finally {
		release();
		URL.revokeObjectURL(url);
	}
});
