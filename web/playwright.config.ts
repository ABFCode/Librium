import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "./e2e",
	testIgnore: "offlinePwa.spec.ts",
	timeout: 30_000,
	expect: {
		timeout: 10_000,
	},
	use: {
		baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000",
		trace: "on-first-retry",
	},
	projects: [
		// Creates the signing key alone, first; see e2e/authWarmup.setup.ts.
		{ name: "auth-warmup", testMatch: /authWarmup\.setup\.ts/ },
		{
			name: "e2e",
			testIgnore: ["offlinePwa.spec.ts", "admin.spec.ts"],
			dependencies: ["auth-warmup"],
		},
		// Alone, last: it closes sign-ups for the whole backend.
		{ name: "admin", testMatch: "admin.spec.ts", dependencies: ["e2e"] },
	],
	webServer: {
		command: "pnpm dev",
		url: "http://localhost:3000",
		reuseExistingServer: !process.env.CI,
	},
});
