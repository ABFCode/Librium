import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { build } from "vite";

/** The app's code for syncing in one piece, to be started once for each device. */
export const bundleDevice = async () => {
	const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
	const result = await build({
		configFile: false,
		logLevel: "error",
		oxc: { jsx: { runtime: "automatic", development: false } },
		root: here("../../.."),
		define: { "process.env.NODE_ENV": '"production"' },
		resolve: {
			alias: [
				{ find: /^convex\/react$/, replacement: here("./convexReact.ts") },
			],
		},
		build: {
			write: false,
			minify: false,
			copyPublicDir: false,
			lib: {
				entry: here("./device.tsx"),
				formats: ["iife"],
				name: "SimDevice",
			},
		},
	});
	const [output] = Array.isArray(result) ? result : [result];
	if (!("output" in output)) {
		throw new Error("The device was not built.");
	}
	return new Script(
		`var window = globalThis, self = globalThis;\n${output.output[0].code}\nSimDevice;`,
	);
};
