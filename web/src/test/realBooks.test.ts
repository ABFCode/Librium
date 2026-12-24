import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseEpubToPayload } from "../lib/epub";
import { rewriteEpubBytes } from "../lib/rewriteEpubCore";
import { DOT_PNG } from "./corpusFixtures";

// Real-library check for parser upgrades. Off unless REAL_BOOKS_DIR names one
// or more folders of EPUBs (separated by the platform path delimiter):
//
//   REAL_BOOKS_DIR=/path/to/books pnpm test:node realBooks
//
// Every book must export with a changed title, author and cover, and the
// export must read back with that identity and the same chapters.

const dirs = (process.env.REAL_BOOKS_DIR ?? "").split(":").filter(Boolean);

const findEpubs = (dir: string, depth = 0): string[] =>
	readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		try {
			if (statSync(path).isDirectory()) {
				return depth < 2 ? findEpubs(path, depth + 1) : [];
			}
		} catch {
			return [];
		}
		return name.toLowerCase().endsWith(".epub") ? [path] : [];
	});

describe.skipIf(dirs.length === 0)("real books", () => {
	it("exports every book with a changed title, author and cover", () => {
		const files = dirs.flatMap((dir) => findEpubs(dir));
		expect(files.length).toBeGreaterThan(0);
		const failures: string[] = [];
		for (const file of files) {
			const name = file.split("/").pop() ?? file;
			try {
				const bytes = new Uint8Array(readFileSync(file));
				const before = parseEpubToPayload(bytes);
				const out = rewriteEpubBytes(
					bytes,
					{ title: "Changed Title", author: "Changed Author" },
					{ bytes: DOT_PNG, mediaType: "image/png" },
				);
				const after = parseEpubToPayload(out);
				const problems = [
					after.metadata.title !== "Changed Title" && "title",
					after.metadata.authors.join("|") !== "Changed Author" && "author",
					after.cover?.bytes.length !== DOT_PNG.length && "cover",
					after.sections.length !== before.sections.length &&
						`chapters ${before.sections.length} -> ${after.sections.length}`,
					// A cover swap must not take content images with it (a drawn
					// cover page points at the old cover file).
					after.images.length < before.images.length &&
						`images ${before.images.length} -> ${after.images.length}`,
				].filter(Boolean);
				if (problems.length > 0) {
					failures.push(`${name}: wrong ${problems.join(", ")}`);
				}
			} catch (err) {
				failures.push(
					`${name}: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		}
		// stderr: Vitest hides console output from passing tests.
		process.stderr.write(
			`real books: ${files.length} checked, ${failures.length} failed\n`,
		);
		expect(failures).toEqual([]);
	}, 1_800_000);
});
