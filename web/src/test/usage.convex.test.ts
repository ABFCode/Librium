import { convexTest } from "convex-test";
import * as fc from "fast-check";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";

// The admin page's running totals. The property that matters: after any mix of
// imports, uploads, re-uploads, rejections and deletions they equal what
// counting the books from scratch gives.

const modules = import.meta.glob("../../convex/**/*.{js,ts}");
const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 1);

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

const step = fc.oneof(
	{
		weight: 4,
		arbitrary: fc.record({
			kind: fc.constant("import" as const),
			size: fc.nat(900_000),
		}),
	},
	{
		weight: 4,
		arbitrary: fc.record({
			kind: fc.constant("upload" as const),
			pick: fc.nat(),
			size: fc.nat(900_000),
		}),
	},
	{
		weight: 2,
		arbitrary: fc.record({
			kind: fc.constant("delete" as const),
			pick: fc.nat(),
		}),
	},
	{
		weight: 1,
		arbitrary: fc.record({ kind: fc.constant("nextDay" as const) }),
	},
	// The totals row goes missing, as for accounts older than the totals.
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("forget" as const) }) },
);

describe("running totals per account", () => {
	test("always equal a count from scratch", async () => {
		vi.stubEnv("QUOTA_ENFORCED", "1");
		vi.stubEnv("FREE_QUOTA_MB", "2"); // small, so some uploads are refused
		vi.useFakeTimers({ now: START, toFake: ["Date"] });
		await fc.assert(
			fc.asyncProperty(fc.array(step, { maxLength: 25 }), async (steps) => {
				vi.setSystemTime(START);
				const t = convexTest(schema, modules);
				const who = t.withIdentity({ subject: "someone" });
				const userId = await who.mutation(api.users.ensureViewer);
				const bookIds: Id<"books">[] = [];
				let hash = 0;
				for (const s of steps) {
					if (s.kind === "import") {
						const result = await who
							.mutation(api.books.registerImport, {
								fileName: "b.epub",
								fileSize: s.size,
								sectionCount: 1,
								contentHash: String(++hash).padStart(64, "0"),
								metadata: { title: "T" },
							})
							.catch(() => null); // over the limit
						if (result) bookIds.push(result.bookId);
					} else if (s.kind === "nextDay") {
						vi.setSystemTime(Date.now() + DAY);
					} else if (s.kind === "forget") {
						await t.run(async (ctx) => {
							const row = await ctx.db.query("accountUsage").first();
							if (row) await ctx.db.delete(row._id);
						});
					} else if (bookIds.length > 0) {
						const index = s.pick % bookIds.length;
						const bookId = bookIds[index];
						if (s.kind === "upload") {
							await who.mutation(internal.books.attachVerified, {
								bookId,
								kind: "epub",
								verifiedSize: s.size,
							});
						} else {
							await who.mutation(internal.books.deleteBookData, { bookId });
							bookIds.splice(index, 1);
						}
					}
				}
				const totals = () =>
					t.run(async (ctx) => {
						const row = await ctx.db.query("accountUsage").first();
						return row && [row.books, row.bytes, row.addedDays];
					});
				const kept = await totals();
				await t.mutation(internal.usage.recount, { userId });
				const counted = await totals();
				// Nothing changed since the row went missing: it is made on demand.
				expect(kept ?? counted).toEqual(counted);
			}),
			{ numRuns: 60 },
		);
	});

	test("can be filled in for everyone at once", async () => {
		vi.useFakeTimers();
		const t = convexTest(schema, modules);
		await t.run(async (ctx) => {
			for (let i = 0; i < 130; i++) {
				const ownerId = await ctx.db.insert("users", {
					authProvider: "better-auth",
					externalId: `u${i}`,
					createdAt: 1,
				});
				await ctx.db.insert("books", {
					ownerId,
					title: "x",
					epubKey: "k",
					fileSize: i,
					createdAt: Date.now(),
					updatedAt: 1,
				});
			}
		});
		await t.action(internal.usage.recountAll);
		await t.finishAllScheduledFunctions(vi.runAllTimers);
		const rows = await t.run((ctx) => ctx.db.query("accountUsage").collect());
		expect(rows).toHaveLength(130);
		expect(rows.reduce((sum, row) => sum + row.bytes, 0)).toBe((129 * 130) / 2);
	});
});
