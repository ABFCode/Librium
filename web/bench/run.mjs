import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";

if (process.platform !== "linux")
	throw Error("Run in Linux with Linux Chromium");
const bundle = await build({
	configFile: false,
	resolve: {
		alias: {
			"../convexClient": fileURLToPath(
				new URL("./offline.js", import.meta.url),
			),
		},
	},
	logLevel: "error",
	build: {
		write: false,
		lib: { entry: "bench/workloads.js", name: "bench", formats: ["iife"] },
	},
});
const browser = await chromium.launch();
try {
	console.log("Chromium", browser.version(), "median milliseconds");
	const page = await browser.newPage();
	page.on("console", (msg) => console.log(msg.text()));
	await page.route("**/*", (route) =>
		route.fulfill({
			contentType: "text/html",
			body: "<!doctype html><body></body>",
		}),
	);
	await page.goto("https://benchmark.invalid/");
	await page.addScriptTag({
		content: bundle[0].output.find((asset) => asset.isEntry).code,
	});
	await page.evaluate(() => window.bench.library());
	await page.evaluate(() => window.bench.sync());
	await page.evaluate(() => window.bench.reader());
	await page.evaluate(() => window.bench.downloads());
} finally {
	await browser.close();
}
