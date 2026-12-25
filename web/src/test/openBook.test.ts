import { describe, expect, it } from "vitest";
import { clothOf, shapeOf, thicknessOf } from "../lib/openBook/look";
import { leafShape, pageHeight, piecesOf } from "../lib/openBook/pages";
import { fits } from "../lib/openBook/picture";
import { isShelf } from "../lib/shelves";
import { choiceFrom, SKIES, skyAt } from "../lib/sky";

const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);

describe("open book", () => {
	it("moves pages from right to left as someone reads", () => {
		for (const thickness of [0.17, 0.4, 0.64]) {
			const left = STEPS.map((at) => pageHeight(-0.9, at, thickness));
			const right = STEPS.map((at) => pageHeight(0.9, at, thickness));
			for (let i = 1; i < STEPS.length; i++) {
				expect(left[i]).toBeGreaterThan(left[i - 1]);
				expect(right[i]).toBeLessThan(right[i - 1]);
			}
		}
	});

	it("never turns a leaf through the pages below it", () => {
		for (const thickness of [0.17, 0.4, 0.64]) {
			for (const at of [0.02, 0.5, 0.98]) {
				for (const turned of STEPS) {
					const leaf = leafShape(turned, at, thickness);
					for (let i = 1; i < leaf.length / 2; i++) {
						const x = leaf[i * 2];
						if (Math.abs(x) < 1.45) {
							expect(leaf[i * 2 + 1]).toBeGreaterThanOrEqual(
								pageHeight(x, at, thickness),
							);
						}
					}
				}
			}
		}
	});

	it("is thicker for longer books, within reason", () => {
		const sizes = [0, 1, 30, 100, 1200, 9000].map(thicknessOf);
		expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
		expect(sizes[0]).toBeCloseTo(0.17);
		expect(sizes.at(-1)).toBeCloseTo(0.64);
	});

	it("is bound in the colour most of its cover has", () => {
		const cover = (...colors: number[][]) =>
			new Uint8ClampedArray(colors.flatMap((color) => [...color, 255]));
		const red = [190, 30, 30];
		const blue = [20, 40, 160];
		expect(clothOf(cover(blue, blue, blue, red))?.hue).toBeCloseTo(231, -1);
		const grey = clothOf(cover([250, 250, 250], [10, 10, 10]));
		expect(grey?.saturation).toBe(0);
		expect(clothOf(cover())).toBeNull();
	});

	it("breaks lines anywhere in Chinese and Japanese, but keeps words whole", () => {
		expect(piecesOf("One  more page")).toEqual(["One", "more", "page"]);
		expect(piecesOf("第一章 end")).toEqual(["第", "一", "章", "end"]);
	});

	it("draws a kept picture again only when the page has another shape", () => {
		const kept = { width: 1440, height: 614 };
		expect(fits(kept, { width: 1400, height: 614 })).toBe(true);
		expect(fits(kept, { width: 1000, height: 614 })).toBe(false);
		expect(fits({ width: 700, height: 300 }, kept)).toBe(false);
		expect(shapeOf(390, 566)).toBe("tall");
		expect(shapeOf(1440, 614)).toBe("wide");
	});
});

describe("light", () => {
	it("covers the whole day, dark at night", () => {
		const day = Array.from({ length: 24 }, (_, hour) => skyAt(hour));
		expect(new Set(day)).toEqual(new Set(SKIES));
		expect([day[0], day[5], day[18], day[23]]).toEqual(Array(4).fill("night"));
		expect([day[6], day[12], day[17]]).toEqual(Array(3).fill("day"));
	});

	it("keeps a choice made when there were four", () => {
		expect(["dawn", "day", "dusk", "night"].map(choiceFrom)).toEqual([
			"day",
			"day",
			"night",
			"night",
		]);
		expect([null, "auto", "nonsense"].map(choiceFrom)).toEqual(
			Array(3).fill("auto"),
		);
	});
});

describe("saved shelf", () => {
	it("accepts only shelves that exist", () => {
		expect(["all", "want", "device", "collection:x"].every(isShelf)).toBe(true);
		expect([null, "", "nonsense"].some(isShelf)).toBe(false);
	});
});
