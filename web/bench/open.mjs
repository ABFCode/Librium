import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { build } from "vite";

if (process.platform !== "linux") throw Error("Use Linux Chromium");
const root = resolve(
	process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? "dist",
);
const offline = process.argv.includes("--offline");
const seed = await build({
	configFile: false,
	logLevel: "error",
	build: {
		write: false,
		lib: { entry: "src/lib/db.ts", name: "fixture", formats: ["iife"] },
	},
});

const browser = await chromium.launch();
try {
	console.log(browser.version(), root, offline ? "offline" : "pending session");
	const page = await browser.newPage({ serviceWorkers: "block" });
	page.on("pageerror", (error) => console.error(error.message));
	const scripts = new Map();
	// Disposable profile. Keep the session check pending. Even the WebSocket
	// terminates here, so a connected socket can be tested without a server.
	await page.routeWebSocket(/.*/, (socket) => {
		if (offline) void socket.close();
	});
	if (offline)
		await page.addInitScript(() =>
			Object.defineProperty(navigator, "onLine", { value: false }),
		);
	await page.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== "https://benchmark.invalid") return;
		if (url.pathname === "/seed")
			return route.fulfill({
				contentType: "text/html",
				body: "<!doctype html>",
			});
		const path = resolve(
			root,
			`.${url.pathname === "/library" ? "/index.html" : url.pathname}`,
		);
		if (path.endsWith(".js")) scripts.set(path, await readFile(path));
		await route.fulfill({ path });
	});
	await page.goto("https://benchmark.invalid/seed");
	const fixture = seed[0].output.find((asset) => asset.isEntry).code;
	await page.addScriptTag({ content: fixture });
	await page.evaluate(async () => {
		localStorage.setItem("librium:wasAuthenticated", "true");
		window.fixture.activateUserDatabase("benchmark");
		await window.fixture.db.books.bulkPut(
			Array.from({ length: 499 }, (_, i) => ({
				bookId: `other${i}`,
				title: `Other ${i}`,
				addedAt: i,
				sectionCount: 1,
				parserVersion: "",
			})),
		);
		await window.fixture.saveImportedBook({
			bookId: "novel",
			title: "Novel",
			images: [],
			sections: Array.from({ length: 1000 }, (_, orderIndex) => ({
				title: `Chapter ${orderIndex}`,
				orderIndex,
				depth: 0,
				blocks: Array.from({ length: orderIndex ? 1 : 120 }, (_, i) => ({
					kind: "paragraph",
					inlines: [
						{
							kind: "text",
							text: "The road led down to the river. ".repeat(6) + i,
						},
					],
				})),
			})),
		});
	});
	// First open, then an existing place. Reset explicitly so an earlier
	// sample's automatic save can't determine the next one's starting point.
	for (const saved of [false, true]) {
		const results = [];
		for (let i = 0; i < (saved ? 8 : 4); i++) {
			await page.goto("https://benchmark.invalid/seed");
			await page.addScriptTag({ content: fixture });
			await page.evaluate(async (saved) => {
				const db = window.fixture.db;
				await db.progress.clear();
				if (saved)
					await db.progress.put({
						bookId: "novel",
						sectionIndex: 0,
						blockIndex: 6,
						blockOffset: 0,
						editedAt: 1,
						dirty: 0,
						syncedServerTime: 1,
					});
			}, saved);
			scripts.clear();
			await page.goto("https://benchmark.invalid/library");
			await page.waitForSelector('a.book-title[href="/reader/novel"]', {
				timeout: 5000,
			});
			await page.waitForTimeout(1400);
			const sizes = () =>
				[...scripts.values()].reduce((sum, js) => sum + gzipSync(js).length, 0);
			const before = sizes();
			const timing = await page.evaluate(async (saved) => {
				const link = document.querySelector(
					'a.book-title[href="/reader/novel"]',
				);
				const start = performance.now();
				link.click();
				let inViewport;
				const frame = () =>
					new Promise((resolve) => requestAnimationFrame(resolve));
				while (performance.now() - start < 5000) {
					await frame();
					const paragraph =
						document.querySelectorAll(".reader-text p")[saved ? 6 : 0];
					if (
						!paragraph?.textContent.includes("river") ||
						!paragraph.checkVisibility({ checkOpacity: true })
					)
						continue;
					const rect = paragraph.getBoundingClientRect();
					if (rect.bottom <= 0 || rect.top >= innerHeight) continue;
					inViewport ??= performance.now() - start;
					if (document.documentElement.matches(":active-view-transition"))
						continue;
					await frame();
					return { inViewport, afterTransition: performance.now() - start };
				}
				throw Error("No visible reader paragraph");
			}, saved);
			const result = {
				...timing,
				libraryGzipBytes: before,
				extraGzipBytes: sizes() - before,
			};

			if (i > 0) results.push(result);
		}
		console.log(
			saved ? "Saved position" : "First open",
			results.length,
			"samples",
		);
		for (const key of Object.keys(results[0])) {
			const values = results
				.map((r) => Number(r[key].toFixed(1)))
				.sort((a, b) => a - b);
			console.log(
				key,
				values[Math.floor(values.length / 2)],
				"range",
				values[0],
				values.at(-1),
			);
		}
	}
} finally {
	await browser.close();
}
