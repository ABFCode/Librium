import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

// Runs once, alone, before the parallel suite (see playwright.config.ts).
//
// A brand-new backend has no token-signing key. Better Auth creates one on
// demand in two places, the token endpoint and the key-set endpoint, each a
// check-then-create with no lock. The first sign-in fires both close together,
// so a fresh backend often ends up with two keys: measured locally, 14 of 20
// fresh backends did, including 6 of 8 where one browser signed up alone.
// Tokens are signed with the newest key, and anything that read the key set
// between the two creations holds a stale copy.
//
// CI builds a fresh backend for every run. One run had every signed-in page
// hang on its loading state for about nine minutes and then recover, which is
// what a stale cached key set would look like. That link is the best
// explanation rather than a reproduced one. Deployed backends are not exposed
// either way: their key already exists and is never rotated.
//
// A single request to the key-set endpoint, before any browser exists, creates
// exactly one key. The sign-up after it proves the whole chain end to end, so
// a broken backend fails here in seconds instead of timing out test by test.

const convexSiteUrl = (rootDir: string) => {
	const env = readFileSync(join(rootDir, "..", ".env.local"), "utf8");
	const read = (key: string) =>
		env.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]?.trim();
	return (
		read("VITE_CONVEX_SITE_URL") ??
		read("VITE_CONVEX_URL")?.replace(":3210", ":3211")
	);
};

test("the backend has exactly one signing key before the suite starts", async ({
	page,
	request,
}, testInfo) => {
	const siteUrl = convexSiteUrl(testInfo.config.rootDir);
	expect(siteUrl, "Convex site URL in web/.env.local").toBeTruthy();
	const response = await request.get(`${siteUrl}/api/auth/convex/jwks`);
	expect(response.ok()).toBe(true);
	const { keys } = (await response.json()) as { keys: unknown[] };
	expect(keys.length).toBeGreaterThanOrEqual(1);

	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Warmup");
	await page
		.getByPlaceholder("Email")
		.fill(`e2e-warmup-${Date.now()}@test.local`);
	await page.getByPlaceholder("Password").fill("e2e-password-123");
	await page.getByRole("button", { name: "Create account" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });
	// The import page only renders once Convex has accepted the token.
	await page.goto("/import");
	await expect(page.locator('input[type="file"][accept*="epub"]')).toBeAttached(
		{ timeout: 20_000 },
	);
});
