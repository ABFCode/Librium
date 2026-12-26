import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	noteStep,
	reportCrash,
	reportProblem,
	startDeviceLog,
	withoutNames,
} from "../lib/deviceLog";

const fetchMock = vi.fn<typeof fetch>();
/** As a page does when it loads. What it noted before stays, so titles differ. */
const load = () =>
	startDeviceLog({ subscribe: () => {} }, () => "session=secret");
const sent = () =>
	fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubEnv("VITE_CONVEX_SITE_URL", "https://log.test");
	fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
	vi.stubGlobal("fetch", fetchMock);
	localStorage.removeItem("librium:deviceLog");
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

it("takes out what tells who someone is or what they read", async () => {
	load();
	for (const [text, clean] of [
		[
			"Unexpected token 'C', \"Chapter 1: The Fall\" is not valid JSON",
			"Unexpected token 'C', “…” is not valid JSON",
		],
		[
			"Cannot read properties of undefined (reading 'length')",
			"Cannot read properties of undefined (reading 'length')",
		],
		["'#a b c' is not a valid selector", "“…” is not a valid selector"],
		["no entry OEBPS/The_Fall.xhtml", "no entry OEBPS/<file>"],
		["mail bob@test.local now", "mail <email> now"],
		[
			"GET https://r2.test/books/j97fyjy27ka9wbfxrvz92rstrs8mr6bf/cover?sig=1 failed",
			"GET https://r2.test/books/<id>/cover failed",
		],
		[
			"at Reader (https://librium.dev/static/index-Bx1.js:10:2345)",
			"at Reader (https://librium.dev/static/index-Bx1.js:10:2345)",
		],
	]) {
		expect(withoutNames(text)).toBe(clean);
	}
	expect(withoutNames("no 'Dune' here", true)).toBe("no “…” here");
});

it("sends a problem once, with the steps before it", async () => {
	load();
	noteStep("Went to /reader");
	reportProblem("sync", "It fails", new Error("why"));
	reportProblem("sync", "It fails", new Error("why"));
	await vi.advanceTimersByTimeAsync(3000);
	expect(fetchMock).toHaveBeenCalledTimes(1);
	const [url, init] = fetchMock.mock.calls[0];
	expect(url).toBe("https://log.test/device-log");
	expect(init?.headers).toMatchObject({
		"better-auth-cookie": "session=secret",
	});
	const [report] = sent();
	expect(JSON.stringify(report)).not.toContain("secret");
	expect(report.problems).toHaveLength(1);
	expect(report.problems[0].detail).toContain("why");
	expect(
		report.problems[0].steps
			.map((step: { what: string }) => step.what)
			.slice(-2),
	).toEqual([expect.stringMatching(/^Started/), "Went to /reader"]);
	await vi.advanceTimersByTimeAsync(120_000);
	expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("keeps a report until it arrives, also through a reload", async () => {
	fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
	load();
	reportProblem("crash", "Broken");
	await vi.advanceTimersByTimeAsync(3000);
	fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
	load();
	await vi.advanceTimersByTimeAsync(10_000);
	expect(sent().flatMap((report) => report.problems)).toMatchObject([
		{ title: "Broken" },
	]);
	expect(localStorage.getItem("librium:deviceLog")).toBe(
		'{"problems":[],"timings":[]}',
	);
});

it("stops when reports aren't wanted from this account", async () => {
	fetchMock.mockResolvedValue(new Response(null, { status: 403 }));
	load();
	reportProblem("crash", "Unwanted");
	await vi.advanceTimersByTimeAsync(3000);
	reportProblem("crash", "Unwanted too");
	await vi.advanceTimersByTimeAsync(120_000);
	expect(fetchMock).toHaveBeenCalledTimes(1);
	expect(localStorage.getItem("librium:deviceLog")).toBeNull();
});

it("leaves out noise from add-ons and requests that were called off", async () => {
	load();
	const fromAddOn = new Error("x");
	fromAddOn.stack = "x@moz-extension://abc/content.js:1:1";
	reportCrash(fromAddOn);
	reportCrash(new DOMException("gone", "AbortError"));
	reportCrash(null, "ResizeObserver loop completed with undelivered");
	await vi.advanceTimersByTimeAsync(10_000);
	expect(fetchMock).not.toHaveBeenCalled();
});
