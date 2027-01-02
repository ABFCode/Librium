import { expect, type Page, test } from "@playwright/test";
import { buildFixtureEpub } from "./fixtureEpub";
import { chapterLine, closePanel, searchFor } from "./reader";
import { scrollToPart } from "./readerFixture";

const password = "e2e-password-123";
const title = "Offline PWA Fixture";

// Signs up, imports one book and waits until the service worker is in charge.
// Returns the book's reader link.
const prepareInstalledApp = async (page: Page, email: string) => {
	await page.goto("/sign-up");
	await page.getByPlaceholder("Name").fill("Offline Reader");
	await page.getByPlaceholder("Email").fill(email);
	await page.getByPlaceholder("Password").fill(password);
	await page.getByRole("button", { name: "Create account" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });

	await page.goto("/import");
	await page.locator('input[type="file"][accept*="epub"]').setInputFiles({
		name: "offline-fixture.epub",
		mimeType: "application/epub+zip",
		buffer: Buffer.from(buildFixtureEpub(title)),
	});
	await expect(page.locator(".import-item")).toHaveAttribute(
		"data-status",
		/done|failed/,
		{
			timeout: 30_000,
		},
	);
	await page.goto("/library");
	const card = page.locator(".book-card", { hasText: title });
	await expect(card).toBeVisible({ timeout: 15_000 });
	const readerHref = await card.getByRole("link").first().getAttribute("href");
	expect(readerHref).toBeTruthy();

	// Wait until the generated worker controls navigations, not merely until it
	// has installed. A reload is required on the first production visit.
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
		if (!navigator.serviceWorker.controller) {
			await new Promise<void>((resolve) => {
				navigator.serviceWorker.addEventListener("controllerchange", () =>
					resolve(),
				);
			});
		}
	});
	await page.reload();
	await expect(card).toBeVisible({ timeout: 15_000 });
	return readerHref as string;
};

test("production PWA cold-starts the library and reader offline", async ({
	page,
	context,
}) => {
	const readerHref = await prepareInstalledApp(
		page,
		`e2e-offline-${Date.now()}@test.local`,
	);

	// Eliminate the online document and its memory cache. A fresh page must be
	// bootstrapped entirely by the production service worker and IndexedDB.
	await page.close();
	await context.setOffline(true);
	const offlinePage = await context.newPage();
	await offlinePage.goto("/library");
	await expect(
		offlinePage.locator(".book-card", { hasText: title }),
	).toBeVisible({ timeout: 20_000 });

	await offlinePage.goto(readerHref);
	const reader = offlinePage.locator(".reader-content .reader-scroll");
	await expect(reader).toContainText("Chapter one, paragraph 2", {
		timeout: 20_000,
	});
	// Cached whole-book search and chapter navigation must not consult Convex.
	await searchFor(offlinePage, "xylophone-harvest");
	// It is in a later chapter, which nobody is told without asking.
	await offlinePage
		.getByRole("button", { name: "Show 1 from later on" })
		.click();
	const result = offlinePage.locator(".reader-hit", {
		hasText: "xylophone-harvest",
	});
	await expect(result).toBeVisible({ timeout: 10_000 });
	await result.click();
	await expect(chapterLine(offlinePage)).toHaveAttribute(
		"aria-valuetext",
		/Chapter II/,
	);

	await closePanel(offlinePage);
	const target = reader.locator('[data-chunk-index="2"]');
	await scrollToPart(target);
	await offlinePage.locator(".reader-bookmark-button").click();
	await expect(offlinePage.locator(".reader-bookmark-notice")).toHaveText(
		/Bookmark added/,
	);
	await offlinePage.waitForTimeout(1_200);

	await context.setOffline(false);
	await offlinePage.reload();
	await expect(chapterLine(offlinePage)).toHaveAttribute(
		"aria-valuetext",
		/Chapter II/,
		{
			timeout: 20_000,
		},
	);
});

// Wi-Fi that is connected but goes nowhere: navigator.onLine stays true while
// every request to the backend fails. A failed session check is not a
// sign-out, so the library must open instead of the sign-in page.
for (const [name, isBlocked] of [
	["every request fails", (url: URL) => ["3210", "3211"].includes(url.port)],
	[
		"only the token request fails",
		(url: URL) => url.pathname.endsWith("/convex/token"),
	],
] as const) {
	test(`library and reader open while online when ${name}`, async ({
		page,
		context,
	}) => {
		const readerHref = await prepareInstalledApp(
			page,
			`e2e-unreachable-${Date.now()}@test.local`,
		);
		await page.close();

		let isDown = true;
		let blocked = 0;
		await context.route(isBlocked, (route) => {
			if (!isDown) {
				return route.continue();
			}
			blocked += 1;
			return route.abort("connectionrefused");
		});
		let syncSignedIn = false;
		await context.routeWebSocket(
			(url) => url.port === "3210",
			(ws) => {
				if (isDown && isBlocked(new URL(ws.url()))) {
					ws.close();
					return;
				}
				const server = ws.connectToServer();
				ws.onMessage((message) => {
					const text = String(message);
					if (text.includes('"Authenticate"') && text.includes('"User"')) {
						syncSignedIn = true;
					}
					server.send(message);
				});
			},
		);

		const strandedPage = await context.newPage();
		await strandedPage.goto("/library");
		expect(await strandedPage.evaluate(() => navigator.onLine)).toBe(true);
		const card = strandedPage.locator(".book-card", { hasText: title });
		await expect(card).toBeVisible({ timeout: 20_000 });
		// Session checks retry; a later failure must not redirect either.
		await strandedPage.waitForTimeout(5_000);
		await expect(card).toBeVisible();
		expect(new URL(strandedPage.url()).pathname).toBe("/library");
		expect(blocked).toBeGreaterThan(0);

		await strandedPage.goto(readerHref);
		const reader = strandedPage.locator(".reader-content .reader-scroll");
		await expect(reader).toContainText("Chapter one, paragraph 2", {
			timeout: 20_000,
		});
		expect(syncSignedIn).toBe(false);

		// What is read meanwhile is kept on the device, by scrolling alone.
		await reader.evaluate((node) => {
			node.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
			node.scrollTo(0, 900);
		});
		const kept = () =>
			strandedPage.evaluate(async () => {
				const user = localStorage.getItem("librium:activeLocalUser") ?? "";
				const request = indexedDB.open(
					`librium:user:${encodeURIComponent(user)}`,
				);
				const db = await new Promise<IDBDatabase>((resolve) => {
					request.onsuccess = () => resolve(request.result);
				});
				const all = db.transaction("progress").objectStore("progress").getAll();
				const rows = await new Promise<{ blockIndex: number }[]>((resolve) => {
					all.onsuccess = () => resolve(all.result);
				});
				db.close();
				return rows[0]?.blockIndex ?? 0;
			});
		await expect.poll(kept).toBeGreaterThan(3);
		// And found again, still without a connection.
		await strandedPage.reload();
		await expect(reader).toContainText("Chapter one, paragraph 2", {
			timeout: 20_000,
		});
		await expect
			.poll(() => reader.evaluate((node) => node.scrollTop))
			.toBeGreaterThan(500);

		// The connection recovers without an `online` or focus event. Sync must
		// sign itself back in, without rebuilding the open book.
		await reader.evaluate((node) => node.setAttribute("data-same-node", ""));
		isDown = false;
		await expect.poll(() => syncSignedIn, { timeout: 30_000 }).toBe(true);
		await strandedPage.waitForTimeout(1_000);
		await expect(reader).toHaveAttribute("data-same-node", "");
	});
}
