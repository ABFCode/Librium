import { expect, type Page, type Route, test } from "@playwright/test";
import { chooseChapter } from "./reader";
import { openNewBook, text } from "./readerFixture";

// What is on this device shows at once, and the sign-in is checked behind it.

/** Makes the page wait for the sign-in as long as it takes: without the moment after
 * which it goes on alone, and without asking again over another line. */
const waitForever = (page: Page) =>
	page.addInitScript(() => {
		const real = window.setTimeout;
		window.setTimeout = ((run: TimerHandler, ms?: number, ...more: unknown[]) =>
			real(
				run,
				ms === 2500 || ms === 3000 ? 60_000 : ms,
				...more,
			)) as typeof real;
	});

/** Keeps every question to the sign-in server waiting until it is let go. */
const holdSignIn = async (page: Page) => {
	await waitForever(page);
	let isOpen = false;
	const waiting: Route[] = [];
	await page.route(/\/api\/auth\//, (route) => {
		if (isOpen) {
			return route.continue();
		}
		waiting.push(route);
	});
	return async () => {
		isOpen = true;
		await Promise.all(waiting.map((route) => route.continue()));
	};
};

const place = (page: Page) =>
	page.evaluate(async () => {
		const { db } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		const [row] = await db.progress.toArray();
		if (!row) {
			return null;
		}
		const { sectionIndex, blockIndex, dirty, syncedServerTime } = row;
		return { sectionIndex, blockIndex, dirty, syncedServerTime };
	});

/** As by hand: a page that moves without that was moved by late pictures or lines. */
const scrollTo = (page: Page, top: number) =>
	text(page).evaluate((element, top) => {
		element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
		element.scrollTo(0, top);
	}, top);
const scrolled = (page: Page) =>
	text(page).evaluate((element) => element.scrollTop);

/** The place once it is on the server, further than the one before. */
const syncedPlace = async (page: Page, after = -1, chapter = 0) => {
	await expect
		.poll(async () => {
			const row = await place(page);
			return (
				row?.dirty === 0 &&
				row.sectionIndex === chapter &&
				row.blockIndex > after
			);
		})
		.toBe(true);
	return place(page);
};

/** Until then the lines are others, and so is what a number of pixels means. */
const hasTypeface = (page: Page) =>
	expect
		.poll(() =>
			page.evaluate(() => document.fonts.check('16px "Literata Variable"')),
		)
		.toBe(true);

/** Chapters take as long as the page's textDelay says. */
const holdText = (page: Page) =>
	page.route(/\/src\/lib\/db\.ts/, async (route) => {
		const response = await route.fetch();
		const code = await response.text();
		const start = /(getLocalBlocks\s*(?:=\s*async\s*)?\([^)]*\)[^{]*\{)/;
		expect(code).toMatch(start);
		await route.fulfill({
			response,
			body: code.replace(
				start,
				"$1 await new Promise((ok) => setTimeout(ok, window.textDelay ?? 0));",
			),
		});
	});

test("a late image cannot undo a scroll before its event arrives", async ({
	page,
}) => {
	await openNewBook(page, "First scroll");
	await hasTypeface(page);
	await syncedPlace(page);
	const top = await text(page).evaluate((element) => {
		const image = document.createElement("img");
		image.hidden = true;
		element.append(image);
		element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
		element.scrollTo(0, 200);
		// Image and font callbacks can run before the next frame delivers scroll.
		image.dispatchEvent(new Event("load"));
		image.remove();
		return element.scrollTop;
	});
	expect(top).toBe(200);
	await syncedPlace(page, 0);
});

test("books show and open before the sign-in is confirmed", async ({
	page,
}) => {
	test.setTimeout(60_000);
	const title = "Quick Start";
	await openNewBook(page, title);
	await syncedPlace(page);
	const letGo = await holdSignIn(page);
	await page.goto("/library");
	const card = page.locator(".book-card", { hasText: title });
	await expect(card).toBeVisible();
	await card.getByRole("link").first().click();
	await expect(text(page)).toContainText("Chapter one, paragraph 2");
	await letGo();
	// Asked while nobody was signed in, the server knows no such book. That must
	// not delete it here.
	await expect(page.getByLabel("Bookmark this place")).toBeEnabled();
	await hasTypeface(page);
	await scrollTo(page, 500);
	await syncedPlace(page, 0);
	await expect(page).toHaveURL(/\/reader\//);
	await expect(text(page)).toContainText("Chapter one, paragraph 2");
	await page.goto("/library");
	await expect(card).toBeVisible();
});

test("a session that has ended leads to the sign-in page", async ({ page }) => {
	const title = "Ended Elsewhere";
	await openNewBook(page, title);
	let answer = () => {};
	const isTime = new Promise<void>((resolve) => {
		answer = resolve;
	});
	await waitForever(page);
	await page.route("**/get-session*", async (route) => {
		await isTime;
		await route.fulfill({
			json: null,
			headers: {
				"access-control-allow-origin": new URL(page.url()).origin,
				"access-control-allow-credentials": "true",
			},
		});
	});
	await page.goto("/library");
	const card = page.locator(".book-card", { hasText: title });
	await expect(card).toBeVisible();
	answer();
	await page.waitForURL("**/sign-in");
	await expect(card).toHaveCount(0);
	await expect(page.getByPlaceholder("Password")).toBeVisible();
	// And from now on nothing shows before someone signs in.
	await page.goto("/library");
	await page.waitForURL("**/sign-in");
	await expect(card).toHaveCount(0);
});

for (const [name, chapter, meanwhile] of [
	["further in the chapter", 0, "nothing"],
	["further in the chapter, though someone has scrolled", 0, "scroll"],
	["in another chapter, though someone has scrolled", 2, "scroll"],
	["in another chapter, though someone has read on", 2, "next"],
	["in another chapter, though someone is on the way to the next", 2, "slow"],
	["in the very chapter that someone is on the way to", 1, "slow"],
] as const) {
	test(`a book that opens early goes to a newer place ${name}`, async ({
		page,
		browser,
	}) => {
		test.setTimeout(60_000);
		const title = `Newer ${chapter} ${meanwhile}`;
		const email = await openNewBook(page, title);
		const address = page.url();
		await hasTypeface(page);
		await scrollTo(page, 200);
		await syncedPlace(page, 0);
		const before = await scrolled(page);
		await page.goto("about:blank");

		const other = await (await browser.newContext()).newPage();
		await other.goto("/sign-in");
		await other.getByPlaceholder("Email").fill(email);
		await other.getByPlaceholder("Password").fill("e2e-password-123");
		await other.getByRole("button", { name: "Sign in" }).click();
		await other.waitForURL("**/library", { timeout: 20_000 });
		await other
			.locator(".book-card", { hasText: title })
			.getByRole("link")
			.first()
			.click();
		await expect(text(other)).toContainText("Chapter one, paragraph 2", {
			timeout: 20_000,
		});
		if (chapter) {
			await chooseChapter(other, chapter);
			await expect(text(other)).toContainText(
				`Chapter ${chapter === 1 ? "two" : "three"}, paragraph 2.`,
			);
		}
		await hasTypeface(other);
		await scrollTo(other, 500);
		const newer = await syncedPlace(other, 3, chapter);
		const there = await scrolled(other);

		const letGo = await holdSignIn(page);
		if (meanwhile === "slow") {
			await holdText(page);
		}
		await page.goto(address);
		await expect(text(page)).toContainText("Chapter one, paragraph 2");
		await expect
			.poll(async () => Math.abs((await scrolled(page)) - before))
			.toBeLessThan(5);
		if (meanwhile === "scroll") {
			await scrollTo(page, 260);
		} else if (meanwhile === "next") {
			await page.getByRole("button", { name: "Next chapter" }).last().click();
			await expect(text(page)).toContainText("Chapter two, paragraph 2.");
		} else if (meanwhile === "slow") {
			await page.evaluate(() => {
				(window as unknown as { textDelay: number }).textDelay = 2_000;
			});
			await page.getByRole("button", { name: "Next chapter" }).last().click();
		}
		await page.waitForTimeout(400);
		await letGo();
		await expect
			.poll(async () => Math.abs((await scrolled(page)) - there))
			.toBeLessThan(5);
		await page.waitForTimeout(1_000);
		// Neither here nor there is the older place put over the newer one.
		expect(await place(page)).toEqual(newer);
		expect(await place(other)).toEqual(newer);
		expect(Math.abs((await scrolled(page)) - there)).toBeLessThan(5);
		// And what is read from here on counts.
		await scrollTo(page, 100);
		await expect
			.poll(async () => (await place(page))?.syncedServerTime)
			.toBeGreaterThan(newer?.syncedServerTime ?? 0);
		expect((await place(page))?.sectionIndex).toBe(chapter);
		await other.context().close();
	});
}

test("a page left open saves nothing over a newer place when it is hidden", async ({
	page,
	context,
}) => {
	test.setTimeout(60_000);
	const title = "Left Open";
	await openNewBook(page, title);
	await hasTypeface(page);
	await scrollTo(page, 200);
	const { syncedServerTime = 0 } = (await syncedPlace(page, 0)) ?? {};
	await page.waitForTimeout(500);
	// As if the phone had read on and this device had heard of it.
	const newer = await page.evaluate(async () => {
		const { db } = await import(
			/* @vite-ignore */ `${location.origin}/src/lib/db.ts`
		);
		const [row] = await db.progress.toArray();
		const place = { ...row, blockIndex: 20, blockOffset: 0 };
		await db.progress.put(place);
		return place.blockIndex;
	});
	await page.waitForTimeout(300);
	await page.evaluate(() => {
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			value: "hidden",
		});
		document.dispatchEvent(new Event("visibilitychange"));
		window.dispatchEvent(new Event("pagehide"));
	});
	await page.waitForTimeout(500);
	expect(await place(page)).toMatchObject({
		blockIndex: newer,
		dirty: 0,
		syncedServerTime,
	});
	await context.close();
});

test("what was read before the sign-in is kept, also when the book is left", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await openNewBook(page, "Left Early");
	await syncedPlace(page);
	const letGo = await holdSignIn(page);
	await page.reload();
	await page.getByRole("button", { name: "Next chapter" }).last().click();
	await expect(text(page)).toContainText("Chapter two, paragraph 2.");
	await page.goto("/library");
	await expect(page.locator(".scene-chapter")).toHaveText(/Chapter II\./);
	await letGo();
	await syncedPlace(page, -1, 1);
});

test("whoever looks something up meanwhile is left there", async ({ page }) => {
	const title = "Looked Up";
	await openNewBook(page, title);
	await syncedPlace(page);
	const letGo = await holdSignIn(page);
	await page.reload();
	await expect(text(page)).toContainText("Chapter one, paragraph 2");
	await chooseChapter(page, 1);
	await expect(text(page)).toContainText("Chapter two, paragraph 2.");
	await letGo();
	await syncedPlace(page, -1, 1);
	await expect(text(page)).toContainText("Chapter two, paragraph 2.");
});

test("a typeface that comes late moves nobody", async ({ page }) => {
	const title = "Late Typeface";
	await openNewBook(page, title);
	await hasTypeface(page);
	await scrollTo(page, 640);
	const old = await syncedPlace(page, 0);
	const before = await scrolled(page);
	let asked = 0;
	await page.route("**/*.woff2", async (route) => {
		asked += 1;
		await new Promise((resolve) => setTimeout(resolve, 900));
		await route.continue();
	});
	await page.reload();
	await expect(text(page)).toContainText("Chapter one, paragraph 2");
	expect(asked).toBeGreaterThan(0);
	await hasTypeface(page);
	await page.waitForTimeout(700);
	expect(Math.abs((await scrolled(page)) - before)).toBeLessThan(3);
	expect(await place(page)).toEqual(old);
});
