import { describe, expect, it } from "vitest";
import { imageSize } from "../lib/imageSize";

const draw = async (type: string, width: number, height: number) => {
	const canvas = new OffscreenCanvas(width, height);
	const pen = canvas.getContext("2d");
	pen?.fillRect(0, 0, width / 2, height);
	return canvas.convertToBlob({ type, quality: 0.8 });
};

describe("imageSize", () => {
	it.each(["image/png", "image/jpeg", "image/webp"])(
		"reads %s",
		async (type) => {
			const picture = await draw(type, 321, 123);
			expect(picture.type).toBe(type);
			expect(await imageSize(picture)).toEqual({ width: 321, height: 123 });
		},
	);

	it("reads every kind of WebP and GIF", async () => {
		const file = (size: number, parts: [number, number[]][]) => {
			const bytes = new Uint8Array(size);
			for (const [at, values] of parts) {
				bytes.set(values, at);
			}
			return new Blob([bytes]);
		};
		const text = (word: string) => [...word].map((c) => c.charCodeAt(0));
		const webp: [number, number[]][] = [
			[0, text("RIFF")],
			[8, text("WEBP")],
		];
		// 640 by 480, less one, in three bytes each.
		expect(
			await imageSize(
				file(40, [...webp, [12, text("VP8X")], [24, [127, 2, 0, 223, 1, 0]]]),
			),
		).toEqual({ width: 640, height: 480 });
		// 14 bits each.
		const bits = 639 | (479 << 14);
		expect(
			await imageSize(
				file(40, [
					...webp,
					[12, text("VP8L")],
					[21, [0, 8, 16, 24].map((by) => (bits >> by) & 255)],
				]),
			),
		).toEqual({ width: 640, height: 480 });
		expect(
			await imageSize(
				file(40, [
					[0, text("GIF89a")],
					[6, [128, 2, 224, 1]],
				]),
			),
		).toEqual({ width: 640, height: 480 });
	});

	it("knows nothing about a drawing or a broken file", async () => {
		expect(await imageSize(new Blob(["<svg/>"]))).toBeUndefined();
		expect(
			await imageSize(new Blob([new Uint8Array(100).fill(0xff)])),
		).toBeUndefined();
		const cut = (await draw("image/png", 9, 9)).slice(0, 20);
		expect(await imageSize(cut)).toBeUndefined();
	});
});
