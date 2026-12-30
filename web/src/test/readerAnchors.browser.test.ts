import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	anchorOffset,
	blockAt,
	findAnchor,
	lastInView,
	moveTo,
	settled,
} from "../lib/readerAnchors";

// Real-layout tests for the anchor math behind progress saves, restore,
// bookmarks, and search jumps. Regression history: pixel offsets didn't
// survive font/width changes, and (blockIndex+1)-style off-by-ones showed
// fresh books as already started.

let container: HTMLDivElement;

const buildChapter = (blockCount: number, blockHeight: number) => {
	container = document.createElement("div");
	container.style.cssText =
		"height: 300px; overflow: auto; position: relative;";
	for (let i = 0; i < blockCount; i++) {
		const p = document.createElement("p");
		p.dataset.chunkIndex = String(i);
		p.style.cssText = `height: ${blockHeight}px; margin: 0;`;
		p.textContent = `block ${i}`;
		container.appendChild(p);
	}
	document.body.appendChild(container);
};

afterEach(() => {
	container?.remove();
});

describe("places in a chapter that scrolls", () => {
	beforeEach(() => buildChapter(20, 100));

	it("finds only the exact block for a mark, even while the chapter changes", async () => {
		const old = blockAt(container, 7);
		expect(old?.textContent).toBe("block 7");
		const next = document.createElement("p");
		next.dataset.chunkIndex = "7";
		next.textContent = "Next chapter";
		old?.replaceWith(next);
		// A reader layout effect can ask again in the very same frame.
		expect(blockAt(container, 7)).toBe(next);
		next.removeAttribute("data-chunk-index");
		expect(blockAt(container, 7)).toBeUndefined();
		expect(blockAt(container, 8)?.textContent).toBe("block 8");

		container.replaceChildren(next);
		next.dataset.chunkIndex = "240";
		await Promise.resolve();
		expect(blockAt(container, 8)).toBeUndefined();
		expect(blockAt(container, 240)).toBe(next);
		expect(lastInView(container)).toBe(240);
	});

	it("reads (0, 0) at the top of a chapter", () => {
		container.scrollTop = 0;
		const anchor = findAnchor(container);
		expect(anchor.blockIndex).toBe(0);
		expect(anchor.fraction).toBe(0);
		expect(anchor.sectionFraction).toBe(0);
	});

	it("round-trips a padded chapter start to the true scroll origin", () => {
		container.style.paddingTop = "40px";
		container.scrollTop = 0;
		const first = container.querySelector("[data-chunk-index='0']");
		expect((first as HTMLElement).offsetTop).toBe(40);

		const anchor = findAnchor(container);
		expect(anchor).toEqual({
			blockIndex: 0,
			fraction: 0,
			sectionFraction: 0,
		});
		expect(anchorOffset(container, anchor)).toBe(0);
	});

	it("restores section start when a duplicate heading removes block zero", () => {
		container.firstElementChild?.remove();
		container.style.paddingTop = "40px";
		expect(container.querySelector("[data-chunk-index='0']")).toBeNull();
		expect(anchorOffset(container, { blockIndex: 0, fraction: 0 })).toBe(0);
	});

	it("identifies the block and fraction under the viewport top", () => {
		// 40% into block 5.
		container.scrollTop = 5 * 100 + 40;
		const anchor = findAnchor(container);
		expect(anchor.blockIndex).toBe(5);
		expect(anchor.fraction).toBeCloseTo(0.4, 5);
	});

	it("round-trips: anchorOffset restores exactly what findAnchor saved", () => {
		container.scrollTop = 731;
		const anchor = findAnchor(container);
		const top = anchorOffset(container, anchor);
		expect(top).not.toBeNull();
		expect(Math.abs((top ?? Number.POSITIVE_INFINITY) - 731)).toBeLessThan(1);
	});

	it("round-trips across a layout change (the cross-device guarantee)", () => {
		container.scrollTop = 5 * 100 + 40;
		const anchor = findAnchor(container);
		// Reflow: every block doubles in height (font-size change analogue).
		for (const node of Array.from(
			container.querySelectorAll("[data-chunk-index]"),
		)) {
			(node as HTMLElement).style.height = "200px";
		}
		const top = anchorOffset(container, anchor);
		// Same block, same 40% through it, in the new geometry.
		expect(top).toBeCloseTo(5 * 200 + 0.4 * 200, 5);
	});

	it("reports sectionFraction = 1 at the very end of the content", () => {
		container.scrollTop = container.scrollHeight - container.clientHeight;
		const anchor = findAnchor(container);
		expect(anchor.sectionFraction).toBe(1);
	});

	it("reports proportional sectionFraction mid-chapter", () => {
		container.scrollTop = 10 * 100; // top of block 10 of 20
		const anchor = findAnchor(container);
		expect(anchor.sectionFraction).toBeCloseTo(0.5, 5);
	});

	it("goes to the next block when one isn't shown, or to the end", () => {
		container.querySelector("[data-chunk-index='5']")?.remove();
		expect(anchorOffset(container, { blockIndex: 5, fraction: 0.8 })).toBe(500);
		expect(anchorOffset(container, { blockIndex: 999, fraction: 0 })).toBe(
			1900,
		);
	});

	it("goes by the share of the chapter when the blocks count otherwise", () => {
		// Saved when half of the chapter was one paragraph.
		const shown = Array.from({ length: 20 }, (_, i) => i);
		expect(
			settled(shown, {
				blockIndex: 1,
				fraction: 0.5,
				sectionFraction: 0.6,
			}),
		).toEqual({ blockIndex: 12, fraction: 0 });
		// Its own numbers are better when they agree, and all there is in old places.
		for (const place of [
			{ blockIndex: 11, fraction: 0.5, sectionFraction: 0.6 },
			{ blockIndex: 3, fraction: 0.5, sectionFraction: 0 },
			{ blockIndex: 17, fraction: 0, sectionFraction: 1 },
		]) {
			const { blockIndex, fraction } = place;
			expect(settled(shown, place)).toEqual({ blockIndex, fraction });
		}
	});

	it("clamps out-of-range fractions instead of overshooting", () => {
		const top = anchorOffset(container, { blockIndex: 5, fraction: 7 });
		expect(top).toBe(5 * 100 + 100);
	});

	it("knows the last block on the screen", () => {
		expect(lastInView(container)).toBe(2);
		container.scrollTop = 510;
		expect(lastInView(container)).toBe(8);
	});

	it("counts from below the bar that lies over the text", () => {
		container.style.scrollPaddingTop = "40px";
		expect(anchorOffset(container, { blockIndex: 5, fraction: 0 })).toBe(460);
		container.scrollTop = 460;
		expect(findAnchor(container)).toMatchObject({ blockIndex: 5, fraction: 0 });
	});
});

describe("places in a chapter that is turned page by page", () => {
	const WIDTH = 400;

	/** Text in columns as wide as the view, as in reader.css. */
	const buildPages = (heights: number[]) => {
		container = document.createElement("div");
		container.dataset.layout = "pages";
		container.style.cssText = `position: relative; box-sizing: border-box; width: ${WIDTH}px; height: 300px; padding: 0 20px; overflow: hidden;`;
		const text = document.createElement("div");
		text.style.cssText =
			"height: 100%; column-count: 1; column-gap: 40px; column-fill: auto;";
		heights.forEach((height, i) => {
			const block = document.createElement("p");
			block.dataset.chunkIndex = String(i);
			block.style.cssText = `height: ${height}px; margin: 0;`;
			text.append(block);
		});
		container.append(text);
		document.body.append(container);
	};

	it("knows the page of a block", () => {
		// Three to a page.
		buildPages(Array(9).fill(100));
		expect(anchorOffset(container, { blockIndex: 0, fraction: 0 })).toBe(0);
		expect(anchorOffset(container, { blockIndex: 2, fraction: 0.5 })).toBe(0);
		expect(anchorOffset(container, { blockIndex: 3, fraction: 0 })).toBe(WIDTH);
		expect(anchorOffset(container, { blockIndex: 8, fraction: 0 })).toBe(
			2 * WIDTH,
		);
		moveTo(container, WIDTH);
		expect(findAnchor(container)).toEqual({
			blockIndex: 3,
			fraction: 0,
			sectionFraction: 3 / 9,
		});
	});

	it("finds its way back into a block that runs over several pages", () => {
		buildPages([100, 1000, 100]);
		for (const page of [1, 2, 3]) {
			const anchor = findAnchor(container, page * WIDTH);
			expect(anchor.blockIndex).toBe(1);
			expect(anchorOffset(container, anchor)).toBe(page * WIDTH);
		}
	});

	it("is the same place when the chapter scrolls", () => {
		buildPages([100, 1000, 100]);
		const { fraction } = findAnchor(container, 2 * WIDTH);
		// 200 of it on the first page and 300 on the second.
		expect(fraction).toBeCloseTo(0.5, 5);
	});

	it("knows the last block on a page", () => {
		buildPages(Array(9).fill(100));
		expect(lastInView(container)).toBe(2);
		expect(lastInView(container, WIDTH)).toBe(5);
		expect(lastInView(container, 2 * WIDTH)).toBe(8);
	});

	it("is finished on the last page", () => {
		buildPages(Array(9).fill(100));
		expect(findAnchor(container, 2 * WIDTH).sectionFraction).toBe(1);
		expect(findAnchor(container, WIDTH).sectionFraction).toBeLessThan(1);
	});
});
