import { readCapped } from "../convex/readCapped";
import allowed from "./allowed.json";

// Both download paths use the same two-bit format map. No caller-supplied URLs.
export function edition(id: number) {
	if (!Number.isSafeInteger(id) || id < 1 || id >= allowed.length * 2) return 0;
	const offset = Math.floor(id / 4) * 2;
	const byte = Number.parseInt(allowed.slice(offset, offset + 2), 16);
	return (byte >> (2 * (id % 4))) & 3;
}

export async function fetchEdition(
	id: number,
	format: number,
): Promise<ArrayBuffer | "unavailable"> {
	const path = `${id}/pg${id}${format === 1 ? "-images-3" : ""}.epub`;
	for (const base of [
		"https://mirror.cs.odu.edu/gutenberg-epub/",
		"https://gutenberg.pglaf.org/cache/epub/",
	]) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 20000);
		try {
			const response = await fetch(base + path, {
				redirect: "manual",
				signal: controller.signal,
			});
			if (response.status !== 200) {
				await response.body?.cancel();
				continue;
			}
			const bytes = await readCapped(response, 10 * 1024 * 1024);
			if (
				bytes[0] === 80 &&
				bytes[1] === 75 &&
				bytes[2] === 3 &&
				bytes[3] === 4
			)
				return bytes.buffer as ArrayBuffer;
		} catch {
			// Let the second mirror handle transient network or size failures.
		} finally {
			clearTimeout(timer);
		}
	}
	return "unavailable";
}
