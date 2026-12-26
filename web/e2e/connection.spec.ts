import { type AddressInfo, createServer } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { openNewBook } from "./readerFixture";

// A phone's connection can die without a word: requests are neither answered
// nor refused. What the page does then, and what it reports about it.

const note = (page: Page) =>
	page.locator("header").getByRole("button", { name: "Not connected" });

type Report = { problems: { kind: string; title: string; detail: string }[] };
const watchReports = async (page: Page) => {
	const bodies: string[] = [];
	await page.route("**/device-log", async (route) => {
		const body = route.request().postData();
		if (body) {
			bodies.push(body);
		}
		await route.fulfill({
			status: 204,
			headers: {
				"access-control-allow-origin": "*",
				"access-control-allow-headers": "content-type, better-auth-cookie",
			},
		});
	});
	return {
		bodies,
		problems: () =>
			bodies.flatMap((body) => (JSON.parse(body) as Report).problems),
	};
};

test("a lost request for the token holds nobody up", async ({ page }) => {
	test.setTimeout(90_000);
	await openNewBook(page, "Lost Token");
	let asked = 0;
	await page.route("**/convex/token", (route) => {
		asked += 1;
		// The first is never answered. It is made again, or a new line is faster.
		return asked === 1 ? undefined : route.continue();
	});
	await page.goto("/admin");
	await expect(
		page.getByText("This page is only for the site owner."),
	).toBeVisible({ timeout: 30_000 });
	expect(asked).toBeGreaterThan(0);
	await expect(note(page)).toHaveCount(0);
});

test("a dead line to the sign-in server is gone around", async ({ page }) => {
	test.setTimeout(60_000);
	await openNewBook(page, "Dead Line");
	// No request to that address is ever answered, whatever is tried.
	await page.route(/\/api\/auth\//, () => {});
	const from = Date.now();
	await page.goto("/admin");
	await expect(
		page.getByText("This page is only for the site owner."),
	).toBeVisible({ timeout: 20_000 });
	expect(Date.now() - from).toBeLessThan(10_000);
	await expect(note(page)).toHaveCount(0);
});

test("a live connection that never opens is explained and reported, and books still open", async ({
	page,
}) => {
	test.setTimeout(90_000);
	const title = "Blocked Connection";
	await openNewBook(page, title);
	const reports = await watchReports(page);
	// Takes every connection and says nothing. A mocked one would count as open.
	let tries = 0;
	const silent = createServer((socket) => {
		tries += 1;
		socket.on("error", () => {});
	});
	await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
	silent.unref();
	await page.addInitScript(
		(port) => {
			const Real = window.WebSocket;
			window.WebSocket = class extends Real {
				constructor(url: string | URL, protocols?: string | string[]) {
					super(
						String(url).endsWith("/sync") ? `ws://127.0.0.1:${port}` : url,
						protocols,
					);
				}
			};
		},
		(silent.address() as AddressInfo).port,
	);
	await page.goto("/admin");
	await expect(page.getByText(/An ad blocker, a VPN/)).toBeVisible({
		timeout: 20_000,
	});
	// Given up and tried again, long before the minute Convex would take.
	await expect.poll(() => tries, { timeout: 15_000 }).toBeGreaterThan(1);
	await page.goto("/library");
	await expect(note(page)).toBeVisible({ timeout: 20_000 });
	await note(page).click();
	await expect(
		page.getByRole("dialog").getByText(/An ad blocker, a VPN/),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect
		.poll(() => reports.problems().find((p) => p.kind === "connection"))
		.toMatchObject({
			title: "The live connection doesn't open, though its server answers",
			detail: expect.stringContaining("Server answers a plain request: yes"),
		});

	await page
		.locator(".book-card", { hasText: title })
		.getByRole("link")
		.first()
		.click();
	await expect(page.locator(".reader-main-scroll")).toContainText(
		"Chapter one, paragraph 2",
	);
	for (const body of reports.bodies) {
		expect(body).not.toMatch(/Blocked|test\.local|paragraph|session_token/i);
	}
});

test("a place is saved soon after the live connection has died", async ({
	page,
}) => {
	test.setTimeout(90_000);
	// Every line has a life of its own. A dead one passes nothing on and says nothing.
	const lines: { isDead: boolean }[] = [];
	await page.routeWebSocket(/\/sync$/, (socket) => {
		const line = { isDead: false };
		lines.push(line);
		const server = socket.connectToServer();
		socket.onMessage((message) => {
			if (!line.isDead) {
				server.send(message);
			}
		});
		server.onMessage((message) => {
			if (!line.isDead) {
				socket.send(message);
			}
		});
	});
	await openNewBook(page, "Died While Reading");
	const isSaved = () =>
		page.evaluate(async () => {
			const { db } = await import(
				/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
			);
			const [place] = await db.progress.toArray();
			return Boolean(place) && !place.dirty;
		});
	await expect.poll(isSaved).toBe(true);

	for (const line of lines) {
		line.isDead = true;
	}
	const before = lines.length;
	await page
		.locator(".reader-main-scroll")
		.evaluate((element) => element.scrollBy(0, 600));
	await expect.poll(isSaved).toBe(false);
	// Convex alone would take a minute to notice.
	await expect.poll(isSaved, { timeout: 30_000 }).toBe(true);
	expect(lines.length).toBeGreaterThan(before);
});

test("a page whose code never arrives says so", async ({ page }) => {
	await page.route(/main\.tsx|\/static\/.*\.js/, () => {});
	await page.goto("/", { waitUntil: "commit" });
	const again = page.getByRole("link", { name: "Try again" });
	await expect(again).toBeHidden();
	await expect(again).toBeVisible({ timeout: 15_000 });
	await page.unrouteAll();
	await again.click();
	await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
	await expect(again).toHaveCount(0);
});
