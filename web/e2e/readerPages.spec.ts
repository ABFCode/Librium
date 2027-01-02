import { expect, type Page, test } from "@playwright/test";
import { chapterLine } from "./reader";
import { isQuiet, openNewBook, place, shell, tap, text } from "./readerFixture";

const pageNumber = (page: Page) => page.locator(".reader-page-number");
const chapterIs = (page: Page, name: RegExp) =>
	expect(chapterLine(page)).toHaveAttribute("aria-valuetext", name);
const turnPages = async (page: Page) => {
	await page.locator('button[data-tooltip="Text and page"]').click();
	await page.getByRole("button", { name: "Pages", exact: true }).click();
	await page.keyboard.press("Escape");
	await expect(page.locator(".reader-look")).toHaveCount(0);
};
/** The blocks that can be seen. */
const inView = (page: Page) =>
	text(page).evaluate((view) => {
		const box = view.getBoundingClientRect();
		return [...view.querySelectorAll<HTMLElement>("[data-chunk-index]")]
			.filter((block) =>
				[...block.getClientRects()].some(
					(rect) => rect.right > box.left + 4 && rect.left < box.right - 4,
				),
			)
			.map((block) => Number(block.dataset.chunkIndex));
	});

test("a chapter can be turned page by page", async ({ page }) => {
	test.setTimeout(120_000);
	await page.setViewportSize({ width: 1000, height: 700 });
	await openNewBook(page, "Pages");
	await turnPages(page);
	await expect(pageNumber(page)).toHaveText(/^1 of \d+$/);
	const count = Number((await pageNumber(page).textContent())?.split(" ")[2]);
	expect(count).toBeGreaterThan(2);

	// Every block is on some page, and none is left out between two.
	const seen = new Set(await inView(page));
	for (let turned = 2; turned <= count; turned++) {
		await page.keyboard.press("ArrowRight");
		await expect(pageNumber(page)).toHaveText(`${turned} of ${count}`);
		await page.waitForTimeout(450);
		for (const block of await inView(page)) {
			seen.add(block);
		}
	}
	expect(shell(page)).toHaveClass(isQuiet);
	expect([...seen].sort((a, b) => a - b)).toEqual(
		Array.from({ length: 31 }, (_, i) => i + 1),
	);
	await expect(page.locator(".reader-turn.is-next")).toBeInViewport();

	// A page that stands still on its way, as on a busy phone, still arrives.
	const restsAt = (index: number) =>
		expect
			.poll(() =>
				text(page).evaluate(
					(element) =>
						element.scrollLeft / element.getBoundingClientRect().width,
				),
			)
			.toBeCloseTo(index, 1);
	const moveTo = (pages: number) =>
		text(page).evaluate(
			(element, by) =>
				element.scrollTo({
					left: element.getBoundingClientRect().width * by,
					behavior: "instant",
				}),
			pages,
		);
	await page.keyboard.press("Home");
	await restsAt(0);
	await page.keyboard.press("ArrowRight");
	await moveTo(0.3);
	await restsAt(1);
	await expect(pageNumber(page)).toHaveText(`2 of ${count}`);
	// The browser's own search shows what it found, wherever that is.
	await moveTo(2.2);
	await restsAt(2);
	await expect(pageNumber(page)).toHaveText(`3 of ${count}`);
	await page.keyboard.press("End");
	await expect(pageNumber(page)).toHaveText(`${count} of ${count}`);
	await restsAt(count - 1);

	// On into the next chapter, and back to the last page of this one.
	await page.keyboard.press(" ");
	await chapterIs(page, /^Chapter II\./);
	await expect(pageNumber(page)).toHaveText(/^1 of/);
	await page.keyboard.press("ArrowLeft");
	await chapterIs(page, /^Chapter I\./);
	await expect(pageNumber(page)).toHaveText(`${count} of ${count}`);

	// The place stays when the window, or the way to read, changes.
	await page.keyboard.press("ArrowLeft");
	await page.waitForTimeout(700);
	const [first] = await inView(page);
	await page.setViewportSize({ width: 1400, height: 700 });
	await expect.poll(() => inView(page)).toContain(first);
	await page.setViewportSize({ width: 1000, height: 700 });
	await expect.poll(async () => (await inView(page))[0]).toBe(first);
	await page.waitForTimeout(600);
	await page.reload();
	await expect(text(page)).toContainText("Chapter one");
	await expect.poll(async () => (await inView(page))[0]).toBe(first);
});

test("a phone turns pages with a tap or a swipe", async ({ browser }) => {
	test.setTimeout(120_000);
	const context = await browser.newContext({
		viewport: { width: 390, height: 700 },
		hasTouch: true,
	});
	const page = await context.newPage();
	await openNewBook(page, "Phone Pages");
	await turnPages(page);
	await expect(pageNumber(page)).toHaveText(/^1 of/);
	await tap(page, 0.9);
	await expect(pageNumber(page)).toHaveText(/^2 of/);
	await expect(shell(page)).toHaveClass(isQuiet);
	await tap(page, 0.1);
	await expect(pageNumber(page)).toHaveText(/^1 of/);

	// Someone who taps quickly means every tap, also while a page still moves.
	const touch = await context.newCDPSession(page);
	for (let taps = 0; taps < 4; taps++) {
		await touch.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: 350, y: 350 }],
		});
		await page.waitForTimeout(80);
		await touch.send("Input.dispatchTouchEvent", {
			type: "touchEnd",
			touchPoints: [],
		});
	}
	await expect(pageNumber(page)).toHaveText(/^5 of/);
	await expect
		.poll(() => text(page).evaluate((element) => element.scrollLeft))
		.toBe(4 * 390);
	for (let taps = 0; taps < 4; taps++) {
		await tap(page, 0.1);
	}
	await expect(pageNumber(page)).toHaveText(/^1 of/);
	const swipe = async (from: number, to: number) => {
		const at = (x: number) => [{ x, y: 350 }];
		await touch.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: at(from),
		});
		for (let step = 1; step <= 6; step++) {
			await touch.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: at(from + ((to - from) * step) / 6),
			});
		}
		await touch.send("Input.dispatchTouchEvent", {
			type: "touchEnd",
			touchPoints: [],
		});
	};
	await swipe(320, 80);
	await expect(pageNumber(page)).toHaveText(/^2 of/);
	// It comes to rest on the page, not between two.
	const width = 390;
	await expect
		.poll(() => text(page).evaluate((element) => element.scrollLeft))
		.toBe(width);
	// Too short to mean it.
	await swipe(200, 180);
	await expect
		.poll(() => text(page).evaluate((element) => element.scrollLeft))
		.toBe(width);
	await expect(pageNumber(page)).toHaveText(/^2 of/);
	await swipe(80, 320);
	await expect(pageNumber(page)).toHaveText(/^1 of/);
	await context.close();
});

test("the line leads to a chapter, also after a reload", async ({ page }) => {
	test.setTimeout(120_000);
	await openNewBook(page, "Line");
	const dragTo = async (part: number) => {
		// It fades in first.
		await page.waitForTimeout(500);
		const line = await chapterLine(page).boundingBox();
		if (!line) {
			throw new Error("There is no line");
		}
		const y = line.y + line.height / 2;
		await page.mouse.move(line.x + line.width / 2, y);
		await page.mouse.down();
		await page.mouse.move(line.x + line.width * part, y, { steps: 5 });
		await page.mouse.up();
		await expect(page.locator(".reader-tip")).toHaveCount(0);
	};
	const start = await text(page).innerText();
	await dragTo(0.98);
	await expect(text(page)).not.toContainText("Chapter one, paragraph 2");
	await expect.poll(async () => (await place(page))?.sectionIndex).toBe(2);
	await page.reload();
	await expect(text(page)).toContainText("paragraph 2");
	await dragTo(0.02);
	await expect.poll(() => text(page).innerText()).toBe(start);
	// Let go where it already was, its label goes all the same.
	await dragTo(0.02);
});

test("the end of a chapter names the one after it, also while that opens", async ({
	page,
}) => {
	test.setTimeout(120_000);
	await openNewBook(page, "Card");
	const next = page.locator(".reader-turn.is-next");
	const named = await next.innerText();
	await page.evaluate(() => {
		const seen = new Set<string>();
		Object.assign(window, { seen });
		new MutationObserver(() => {
			const text = document.querySelector(".reader-title")?.textContent;
			const card = document.querySelector(".reader-turn.is-next")?.textContent;
			seen.add(`${text} > ${card}`);
		}).observe(document.body, {
			subtree: true,
			childList: true,
			characterData: true,
		});
	});
	await next.click();
	await expect(next).not.toHaveText(named);
	await page.waitForTimeout(300);
	const seen = await page.evaluate(() => [
		...(window as unknown as { seen: Set<string> }).seen,
	]);
	// Each title only ever with its own card.
	expect(new Set(seen.map((pair) => pair.split(" > ")[0])).size).toBe(
		seen.length,
	);
});
