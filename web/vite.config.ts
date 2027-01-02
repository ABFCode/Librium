import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// "0.23.1 1a2b3c4": the latest release in the changelog, and the commit. For
// the reports of problems on people's devices.
const orElse = (find: () => string | undefined, other: string): string => {
	try {
		return find() ?? other;
	} catch {
		return other;
	}
};
const release = orElse(
	() =>
		/^## (\d\S*)/m.exec(
			readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8"),
		)?.[1],
	"?",
);
const commit = orElse(
	() =>
		process.env.CF_PAGES_COMMIT_SHA ??
		execSync("git rev-parse HEAD", {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}),
	"",
).slice(0, 7);

const config = defineConfig({
	define: {
		"import.meta.env.VITE_APP_VERSION": JSON.stringify(
			`${release} ${commit}`.trim(),
		),
	},
	// Not the default "assets": for some seconds after a deploy Cloudflare can
	// answer a new file with index.html, and those answers were once cached for
	// a year under /assets (2026-12-24). See pagesRouting.test.ts.
	build: {
		assetsDir: "static",
		// Small fonts would be written into the stylesheet, where the security
		// rules (font-src 'self' in public/_headers) block them.
		assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
	},
	resolve: {
		tsconfigPaths: true,
		alias: {
			"@": fileURLToPath(new URL("./src", import.meta.url)),
		},
	},
	plugins: [
		tailwindcss(),
		devtools(),
		// File-based routing (must come before the React plugin).
		tanstackRouter({ target: "react", autoCodeSplitting: true }),
		viteReact(),

		// Offline-capable app shell: precache the built assets so the app boots
		// with no network (content comes from IndexedDB — see src/lib/db.ts).
		VitePWA({
			registerType: "autoUpdate",
			workbox: {
				globPatterns: ["**/*.{js,css,html,svg,ico,png,woff,woff2}"],
				// Pages may answer this page with status 404, and one failed file makes
				// the whole install fail.
				// Italics in other scripts are few and come when they are needed.
				globIgnores: [
					"404.html",
					"**/literata-{cyrillic,greek,vietnamese,extra}*-italic-*",
				],
				navigateFallback: "/index.html",
				// The ready-made pictures of the open book: each device needs only a
				// few of them, so they are kept once they have been shown.
				runtimeCaching: [
					// Cover thumbnails are only needed on Discover.
					{
						urlPattern: /\/static\/.*\.jpg$/,
						handler: "CacheFirst",
						options: {
							cacheName: "discover-art",
							cacheableResponse: { statuses: [200] },
							expiration: { maxEntries: 150 },
						},
					},
					{
						urlPattern: /\/static\/.*\.webp$/,
						handler: "CacheFirst",
						options: {
							cacheName: "open-book",
							cacheableResponse: { statuses: [200] },
							expiration: { maxEntries: 40 },
						},
					},
				],
			},
			manifest: {
				name: "Librium",
				short_name: "Librium",
				description: "Your personal library, reimagined for focus and flow.",
				start_url: "/",
				display: "standalone",
				background_color: "#171412",
				theme_color: "#171412",
				icons: [
					{
						src: "/icon.svg",
						sizes: "any",
						type: "image/svg+xml",
						purpose: "any",
					},
					// PNG fallbacks: Android install prompts require 192/512, and a
					// padded maskable variant keeps the mark inside adaptive shapes.
					{ src: "/icon-192.png", sizes: "192x192", type: "image/png" },
					{ src: "/icon-512.png", sizes: "512x512", type: "image/png" },
					{
						src: "/icon-512-maskable.png",
						sizes: "512x512",
						type: "image/png",
						purpose: "maskable",
					},
				],
			},
		}),
	],
});

export default config;
