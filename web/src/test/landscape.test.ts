import { describe, expect, it } from "vitest";
import { drawLandscape, PALETTES } from "../lib/landscape";
import { isShelf } from "../lib/shelves";
import { SKIES, skyAt } from "../lib/sky";

describe("landscape", () => {
	it.each([
		[320, 566],
		[390, 566],
		[1024, 614],
		[1440, 614],
		[3440, 614],
	])("keeps the walk on the page at %i wide", (width, height) => {
		const { trail, temple } = drawLandscape(
			width,
			height,
			PALETTES.day,
			"library",
		);
		if (!trail) {
			throw new Error("no trail");
		}
		const steps = [0, 0.25, 0.5, 0.75, 1].map(trail.at);
		for (const [i, { x, y }] of steps.entries()) {
			expect(x).toBeGreaterThan(0);
			expect(x).toBeLessThan(temple.x);
			// Below the title and above the books that stand in front.
			expect(y).toBeGreaterThan(height * 0.4);
			expect(y).toBeLessThan(height - 150);
			if (i > 0) {
				expect(x).toBeGreaterThan(steps[i - 1].x);
			}
		}
		// Bad progress must not send the walker off the page.
		expect(trail.at(-3)).toEqual(trail.at(0));
		expect(trail.at(9)).toEqual(trail.at(1));
	});

	it("draws the same hills every time, and none for a bare view", () => {
		const draw = () => drawLandscape(1200, 614, PALETTES.night, "library");
		expect(draw().hills).toEqual(draw().hills);
		expect(drawLandscape(1200, 900, PALETTES.day, "welcome").trail).toBeNull();
	});
});

describe("sky", () => {
	it("covers the whole day, dark at night", () => {
		const day = Array.from({ length: 24 }, (_, hour) => skyAt(hour));
		expect(new Set(day)).toEqual(new Set(SKIES));
		expect([day[0], day[4], day[20], day[23]]).toEqual(Array(4).fill("night"));
		expect([day[6], day[12], day[18]]).toEqual(["dawn", "day", "dusk"]);
	});
});

describe("saved shelf", () => {
	it("accepts only shelves that exist", () => {
		expect(["all", "want", "device", "collection:x"].every(isShelf)).toBe(true);
		expect([null, "", "nonsense"].some(isShelf)).toBe(false);
	});
});
