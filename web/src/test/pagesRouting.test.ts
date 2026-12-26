import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const read = (path: string) =>
	readFileSync(resolve(process.cwd(), path), "utf8");

// Cloudflare Pages: without 404.html a missing file answers with the app's
// page and status 200. Just after a deploy that included new script files, and
// the wrong answer was cached (2026-12-24). With 404.html it answers 404, but
// then only the addresses in _redirects open the app.
it("missing files answer 404 and every app route is still served", () => {
	expect(existsSync(resolve(process.cwd(), "public/404.html"))).toBe(true);

	const routes = [
		...read("src/routeTree.gen.ts").matchAll(/^\s+fullPath: '([^']+)'/gm),
	]
		.map((match) => match[1].replace(/\/\$[^/]+$/, "/*"))
		.filter((route) => route !== "/");
	expect(routes).toContain("/library");

	const served = read("public/_redirects")
		.split("\n")
		.filter((line) => line && !line.startsWith("#"));
	expect(served.sort()).toEqual(routes.map((route) => `${route} / 200`).sort());
});

it("the installed app does not try to download the 404 page", () => {
	expect(read("vite.config.ts")).toMatch(/globIgnores: \[\s*"404\.html"/);
});
