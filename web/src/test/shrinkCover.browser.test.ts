import { expect, it } from "vitest";
import { shrinkCover } from "../lib/shrinkCover";

const picture = async (width: number, height: number) => {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
	// Noise, so that it doesn't compress.
	const pixels = pen.createImageData(width, height);
	const words = new Uint32Array(pixels.data.buffer);
	let seed = 1;
	for (let i = 0; i < words.length; i++) {
		seed = Math.imul(seed, 48271) + 11;
		words[i] = seed | 0xff000000;
	}
	pen.putImageData(pixels, 0, 0);
	return await new Promise<Blob>((resolve) =>
		canvas.toBlob((blob) => resolve(blob as Blob), "image/png"),
	);
};

it("makes a huge cover small enough, and keeps its shape", async () => {
	const huge = await picture(2400, 3600);
	expect(huge.size).toBeGreaterThan(10 * 1024 * 1024);
	const small = await shrinkCover(huge);
	expect(small.type).toBe("image/jpeg");
	expect(small.size).toBeLessThan(4 * 1024 * 1024);
	const { width, height } = await createImageBitmap(small);
	expect([width, height]).toEqual([1200, 1800]);
});

it("leaves other covers and unreadable files alone", async () => {
	const usual = await picture(300, 450);
	expect(await shrinkCover(usual)).toBe(usual);
	const broken = new Blob([new Uint8Array(3 * 1024 * 1024)]);
	expect(await shrinkCover(broken)).toBe(broken);
});
