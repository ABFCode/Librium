import { describe, expect, it } from "vitest";
import type { AdminAccount } from "../../convex/adminPanel";
import { axisTicks } from "../components/admin/charts";
import { makeColumns } from "../components/admin/Overview";
import { buildFeed } from "../components/admin/shared";
import { toCsv } from "../lib/csv";

const DAY = 24 * 60 * 60 * 1000;
const NOON = Date.UTC(2026, 11, 24, 12);

describe("chart columns", () => {
	it("end with today and meet without gaps or overlap", () => {
		for (const [days, bucketDays] of [
			[7, 1],
			[30, 1],
			[91, 7],
		]) {
			const spans: [number, number][] = [];
			const columns = makeColumns(NOON, days, bucketDays, (from, to) => {
				spans.push([from, to]);
				return 0;
			});
			expect(columns).toHaveLength(days / bucketDays);
			expect(spans[spans.length - 1][1]).toBe(Date.UTC(2026, 11, 25));
			expect(spans[0][0]).toBe(Date.UTC(2026, 11, 25) - days * DAY);
			for (let i = 1; i < spans.length; i++) {
				expect(spans[i][0]).toBe(spans[i - 1][1]);
			}
		}
	});
});

describe("axis", () => {
	it.each([0, 1, 3, 4, 5, 9, 10, 37, 141, 999, 12345])(
		"covers %i in a few whole steps",
		(max) => {
			const ticks = axisTicks(max);
			expect(ticks[0]).toBe(0);
			expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(Math.max(1, max));
			expect(ticks.length).toBeLessThanOrEqual(5);
			expect(ticks.every(Number.isInteger)).toBe(true);
			expect(new Set(ticks).size).toBe(ticks.length);
		},
	);
});

describe("activity feed", () => {
	const account = (id: string, createdAt: number, wasInvited = false) =>
		({ id, createdAt, wasInvited }) as AdminAccount;

	it("mixes in people who joined by themselves, but not those invited", () => {
		const feed = buildFeed(
			[
				{
					id: "1",
					action: "invited",
					externalId: "sam",
					createdAt: 5,
				} as never,
			],
			[account("sam", 5, true), account("eve", 9)],
		);
		expect(feed.map((entry) => entry.accountId)).toEqual(["eve", "sam"]);
		// Their invite scrolled out of the loaded part: still not "joined".
		expect(buildFeed([], [account("sam", 5, true)])).toEqual([]);
	});

	it("holds back older sign-ups until the actions around them are loaded", () => {
		const feed = buildFeed([], [account("eve", 9), account("old", 2)], 5);
		expect(feed.map((entry) => entry.accountId)).toEqual(["eve"]);
	});
});

describe("spreadsheet export", () => {
	it("quotes everything and never lets a name run as a formula", () => {
		expect(
			toCsv([
				["a,b", 'say "hi"', -5],
				["=HYPERLINK(1)", "@x", "ok"],
			]),
		).toBe(`"a,b","say ""hi""","-5"\r\n"'=HYPERLINK(1)","'@x","ok"`);
	});
});
