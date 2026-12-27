import { expect, type Page, test } from "@playwright/test";
import { buildEpub } from "./fixtureEpub";
import { chapterLine, chooseChapter } from "./reader";
import { openNewBook, text } from "./readerFixture";
import { select, selectionBar } from "./selection";

// With a voice that says nothing: test browsers have none. What it was given to say,
// and an end to each sentence, are all that the app sees of a real one as well.

declare global {
	interface Window {
		said: string[];
		saidBy: string[];
		shown: string[];
		pace: number;
	}
}
const giveVoice = (page: Page) =>
	page.addInitScript(() => {
		window.said = [];
		window.saidBy = [];
		window.pace = 60;
		let current: { onend?: () => void; text: string } | null = null;
		let timer = 0;
		const synth = Object.assign(new EventTarget(), {
			getVoices: () => [
				{
					name: "Test",
					voiceURI: "test",
					lang: "en-US",
					localService: true,
					default: true,
				},
				{
					name: "Other",
					voiceURI: "other",
					lang: "en-GB",
					localService: false,
					default: false,
				},
				{
					name: "Française",
					voiceURI: "fr",
					lang: "fr-FR",
					localService: true,
					default: false,
				},
				{
					name: "Koreanisch",
					voiceURI: "ko",
					lang: "ko-KR",
					localService: true,
					default: false,
				},
			],
			speak: (utterance: {
				onend?: () => void;
				text: string;
				voice?: { name: string };
			}) => {
				current = utterance;
				window.said.push(utterance.text);
				window.saidBy.push(utterance.voice?.name ?? "nobody");
				timer = window.setTimeout(() => {
					if (current === utterance) {
						utterance.onend?.();
					}
				}, window.pace);
			},
			cancel: () => {
				window.clearTimeout(timer);
				current = null;
			},
		});
		Object.defineProperty(window, "speechSynthesis", { value: synth });
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			value: class {
				constructor(readonly text: string) {}
			},
		});
	});
const said = (page: Page) => page.evaluate(() => window.said);
const pace = (page: Page, ms: number) =>
	page.evaluate((ms) => {
		window.pace = ms;
	}, ms);
const player = (page: Page) => page.getByRole("region", { name: "Read aloud" });
const spoken = (page: Page) =>
	page.evaluate(() => {
		const [range] = [...(CSS.highlights.get("reader-spoken") ?? [])];
		const box = (range as Range | undefined)?.getBoundingClientRect();
		return range
			? {
					text: String(range),
					isSeen: Boolean(
						box && box.top > 40 && box.bottom < innerHeight && box.left >= 0,
					),
				}
			: null;
	});
const toggle = (page: Page) =>
	page.getByRole("button", { name: "Read aloud", exact: true });

test("a book is read aloud from here, along with the page and into the next chapter", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await giveVoice(page);
	await openNewBook(page, "Read Aloud");
	await pace(page, 150);
	await toggle(page).click();
	await expect.poll(async () => (await said(page)).length).toBeGreaterThan(3);
	expect((await said(page)).slice(0, 3)).toEqual([
		"Chapter I. The Fixture Begins",
		'She said, "what are you doing out here?"',
		"Chapter one, paragraph 2.",
	]);
	// The page goes along, and shows what is being said.
	await expect
		.poll(() => said(page), { timeout: 15_000 })
		.toContain("Chapter one, paragraph 15.");
	await expect.poll(() => spoken(page)).toMatchObject({ isSeen: true });

	// Someone who looks elsewhere is left alone, and can go back.
	await pace(page, 700);
	await page.mouse.move(600, 300);
	for (let i = 0; i < 12; i++) {
		await page.mouse.wheel(0, -150);
		await page.waitForTimeout(40);
	}
	const back = player(page).getByRole("button", { name: "Go there" });
	await expect(back).toBeVisible();
	const heard = (await said(page)).length;
	await expect
		.poll(async () => (await said(page)).length)
		.toBeGreaterThan(heard + 1);
	expect(await spoken(page)).not.toMatchObject({ isSeen: true });
	await back.click();
	await expect.poll(() => spoken(page)).toMatchObject({ isSeen: true });
	await expect(back).toHaveCount(0);

	await player(page).getByRole("button", { name: "Pause" }).click();
	const before = (await said(page)).length;
	await page.waitForTimeout(500);
	expect((await said(page)).length).toBe(before);
	// The same sentence again, and the one before.
	await player(page).getByRole("button", { name: "Play" }).click();
	const all = await said(page);
	expect(all[before]).toBe(all[before - 1]);
	await player(page).getByRole("button", { name: "Pause" }).click();

	// Stopped and started, it goes on there, not at the top of the page.
	const last = (await said(page)).at(-1);
	await pace(page, 5_000);
	await player(page).getByRole("button", { name: "Stop" }).click();
	await toggle(page).click();
	await expect.poll(async () => (await said(page)).length).toBe(all.length + 1);
	expect((await said(page)).at(-1)).toBe(last);
	await player(page).getByRole("button", { name: "Pause" }).click();

	// To the end of the chapter and over it. The place is saved by the voice.
	await pace(page, 25);
	await player(page).getByRole("button", { name: "Play" }).click();
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Middle/, {
		timeout: 15_000,
	});
	await expect.poll(() => said(page)).toContain("Chapter II. The Middle");
	await player(page)
		.getByRole("button", { name: "Stop reading aloud" })
		.click();
	await expect(player(page)).toHaveCount(0);
	expect(await spoken(page)).toBeNull();
	await page.reload();
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Middle/, {
		timeout: 15_000,
	});
});

test("it begins at selected words, with another voice and speed, and stops in time", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await giveVoice(page);
	await openNewBook(page, "Chosen Voice");
	await chooseChapter(page, 2);
	await expect(text(page)).toContainText("Chapter three, paragraph 5.");
	await select(page, "Chapter three, paragraph 5");
	await selectionBar(page).getByRole("button", { name: "Listen" }).click();
	await expect
		.poll(async () => (await said(page))[0])
		.toContain("Chapter three, paragraph 5.");

	await player(page).getByRole("button", { name: "Voice and speed" }).click();
	const sheet = page.getByRole("region", { name: "Voice and speed" });
	// Only those that speak the language of the text.
	await expect(sheet.locator("option")).toHaveText(["Test", "Other (online)"]);
	await sheet.locator("select").selectOption("Other (online)");
	await expect(sheet).toContainText("sends the text it reads to its maker");
	await sheet.getByRole("slider").fill("1.4");
	await expect(sheet.getByText("1.4×")).toBeVisible();
	await sheet.getByRole("button", { name: "Chapter" }).click();
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);

	// It ends with the book here.
	await expect(player(page).getByRole("button", { name: "Play" })).toBeVisible({
		timeout: 15_000,
	});
	expect((await said(page)).slice(-2)).toEqual([
		"Chapter three, paragraph 20.",
		"Winding down now.",
	]);
});

/** The place this device has stored. */
const stored = (page: Page) =>
	page.evaluate(async () => {
		const user = localStorage.getItem("librium:activeLocalUser") ?? "";
		const name = `librium:user:${encodeURIComponent(user)}`;
		const db = await new Promise<IDBDatabase>((done, failed) => {
			const request = indexedDB.open(name);
			request.onsuccess = () => done(request.result);
			request.onerror = () => failed(request.error);
		});
		const rows = await new Promise<
			{ sectionIndex: number; blockIndex: number }[]
		>((done) => {
			const request = db
				.transaction("progress")
				.objectStore("progress")
				.getAll();
			request.onsuccess = () => done(request.result);
		});
		db.close();
		return rows[0] && [rows[0].sectionIndex, rows[0].blockIndex];
	});
/** Puts the page out of sight, or back. */
const show = (page: Page, isShown: boolean) =>
	page.evaluate(
		(state) => {
			Object.defineProperty(document, "visibilityState", {
				configurable: true,
				get: () => state,
			});
			document.dispatchEvent(new Event("visibilitychange"));
		},
		isShown ? "visible" : "hidden",
	);
const play = (page: Page, name: "Play" | "Pause") =>
	player(page).getByRole("button", { name }).click();
const spokenBlock = (page: Page) =>
	page.evaluate(() => {
		const [range] = [...(CSS.highlights.get("reader-spoken") ?? [])];
		const at = (range as Range | undefined)?.startContainer.parentElement;
		return Number(
			at?.closest<HTMLElement>("[data-chunk-index]")?.dataset.chunkIndex,
		);
	});

test("out of sight the voice keeps the place, also when it was paused there", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await giveVoice(page);
	await openNewBook(page, "Out Of Sight");
	await toggle(page).click();
	await expect.poll(async () => (await said(page)).length).toBeGreaterThan(2);
	await show(page, false);
	await expect
		.poll(async () => (await stored(page))?.[0], { timeout: 20_000 })
		.toBe(1);
	// The page still stands in the first chapter. Closed now, it saves nothing.
	await play(page, "Pause");
	const place = await stored(page);
	await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
	await page.waitForTimeout(400);
	expect(await stored(page)).toEqual(place);

	await openedAgain(page);
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Middle/);
});
/** A new visit, with a page that is in sight. */
const openedAgain = async (page: Page) => {
	await page.reload();
	await expect(toggle(page)).toBeEnabled({ timeout: 15_000 });
};

test("back in sight the page catches up once, and then leaves a paused reader alone", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await giveVoice(page);
	await openNewBook(page, "Caught Up");
	await toggle(page).click();
	await show(page, false);
	await expect
		.poll(async () => (await stored(page))?.[0], { timeout: 20_000 })
		.toBe(1);
	await play(page, "Pause");
	await show(page, true);
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Middle/);
	await expect.poll(() => spoken(page)).toMatchObject({ isSeen: true });

	// Read on by eye, away and back.
	await chooseChapter(page, 2);
	await expect(text(page)).toContainText("Chapter three, paragraph 5.");
	await expect
		.poll(async () => (await stored(page))?.[0], { timeout: 5_000 })
		.toBe(2);
	await show(page, false);
	await show(page, true);
	await page.waitForTimeout(700);
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /End/);
	expect((await stored(page))?.[0]).toBe(2);
});

test("started somewhere else it begins there, and an end elsewhere leaves the page alone", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await giveVoice(page);
	await openNewBook(page, "Somewhere Else");
	await pace(page, 5_000);
	await toggle(page).click();
	await expect.poll(async () => (await said(page)).length).toBe(1);
	await toggle(page).click();
	await chooseChapter(page, 2);
	await expect(text(page)).toContainText("Chapter three, paragraph 5.");
	// All chapters that the page shows from now on.
	await page.evaluate(() => {
		const line = document.querySelector(".reader-range");
		window.shown = [];
		new MutationObserver(() =>
			window.shown.push(line?.getAttribute("aria-valuetext") ?? ""),
		).observe(line as Element, { attributes: true });
	});
	await toggle(page).click();
	await expect
		.poll(async () => (await said(page)).at(-1))
		.toBe("Chapter III. The End");
	expect((await page.evaluate(() => window.shown)).join()).not.toMatch(
		/Fixture/,
	);

	// Looking elsewhere when the book is over. The page is the place again.
	await chooseChapter(page, 0);
	await expect(
		player(page).getByRole("button", { name: "Go there" }),
	).toBeVisible();
	await pace(page, 20);
	await player(page).getByRole("button", { name: "One sentence on" }).click();
	await expect(player(page)).toHaveCount(0, { timeout: 15_000 });
	await expect(chapterLine(page)).toHaveAttribute("aria-valuetext", /Fixture/);
	await chooseChapter(page, 1);
	await expect
		.poll(async () => (await stored(page))?.[0], { timeout: 5_000 })
		.toBe(1);
});

test("on a wide screen it turns the pages, and stops when someone turns one", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await page.setViewportSize({ width: 1920, height: 900 });
	await page.addInitScript(() =>
		localStorage.setItem("librium:reader-layout", "pages"),
	);
	await giveVoice(page);
	await openNewBook(page, "Wide Pages");
	await pace(page, 120);
	await toggle(page).click();
	await expect
		.poll(() => said(page), { timeout: 15_000 })
		.toContain("Chapter one, paragraph 20.");
	const isShown = () =>
		page.evaluate(() => {
			const [range] = [...(CSS.highlights.get("reader-spoken") ?? [])];
			const box = (range as Range | undefined)?.getClientRects()[0];
			const room = document
				.querySelector(".reader-main-scroll")
				?.getBoundingClientRect();
			return box && room
				? box.left >= room.left && box.left < room.right
				: null;
		});
	await expect.poll(isShown).toBe(true);
	await pace(page, 900);
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("ArrowLeft");
	await expect(
		player(page).getByRole("button", { name: "Go there" }),
	).toBeVisible();
	const count = (await said(page)).length;
	await expect
		.poll(async () => (await said(page)).length)
		.toBeGreaterThan(count);
	expect(await isShown()).toBe(false);
	await player(page).getByRole("button", { name: "Go there" }).click();
	await expect.poll(isShown).toBe(true);
	expect(await spokenBlock(page)).toBeGreaterThan(10);
});

test("a French book has a French voice, also after it was opened again", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await giveVoice(page);
	const words = "Il est entré dans la vieille maison sans faire de bruit.";
	const book = buildEpub(
		"Livre",
		[
			["c1", "Chapitre 1", `<p>${words}</p>`.repeat(12)],
			["c2", "Chapitre 2", `<p>${words}</p>`.repeat(12)],
		],
		undefined,
		"fr",
	);
	await openNewBook(page, "Livre", book, "Il est entr");
	await openedAgain(page);
	await toggle(page).click();
	await expect.poll(async () => (await said(page)).length).toBeGreaterThan(16);
	expect([...new Set(await page.evaluate(() => window.saidBy))]).toEqual([
		"Française",
	]);
});
