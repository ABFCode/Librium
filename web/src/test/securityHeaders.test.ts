import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const headers = readFileSync(resolve(process.cwd(), "public/_headers"), "utf8");

describe("Cloudflare Pages security headers", () => {
	it("keeps the baseline browser hardening policy", () => {
		for (const directive of [
			"Content-Security-Policy:",
			"default-src 'self'",
			"script-src 'self'",
			"object-src 'none'",
			// The sound that gives a book read aloud its lock-screen buttons.
			"media-src 'self' blob:;",
			"frame-ancestors 'none'",
			"Strict-Transport-Security:",
			"X-Frame-Options: DENY",
			"X-Content-Type-Options: nosniff",
			"Permissions-Policy:",
		]) {
			expect(headers).toContain(directive);
		}
	});

	it("does not cache the service-worker entry point", () => {
		expect(headers).toContain("/sw.js");
		expect(headers).toContain(
			"Cache-Control: no-cache, no-store, must-revalidate",
		);
	});

	// Pages answers a missing file with index.html and status 200, also for a
	// file whose deploy is still spreading. A long cache rule applies to that
	// answer too and leaves the site blank. The service worker already keeps
	// the real files on the device, so the rule isn't needed.
	it("never lets a wrong answer be cached for long", () => {
		expect(headers).not.toMatch(/immutable|max-age=(?!31536000; include)[1-9]/);
	});
});
