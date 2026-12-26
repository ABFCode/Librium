import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { buildFixtureEpub } from "./fixtureEpub";
import { chapterLine, chooseChapter, openPanel } from "./reader";
import { openNewBook } from "./readerFixture";

const stamp = Date.now();
const email = `e2e-sync-durability-${stamp}@test.local`;
const password = "e2e-password-123";
const title = "Sync Durability Fixture";

const cardFor = (page: Page) => page.locator(".book-card", { hasText: title });

const openBook = async (page: Page) => {
	await page.goto("/library");
	await expect(cardFor(page)).toBeVisible({ timeout: 20_000 });
	await cardFor(page).getByRole("link").first().click();
	await expect(chapterLine(page)).toHaveAttribute(
		"aria-valuetext",
		/Chapter I/,
		{
			timeout: 20_000,
		},
	);
};

const openSettings = async (page: Page) => {
	await page.locator('button[data-tooltip="Text and page"]').click();
	await expect(page.locator(".reader-look")).toBeVisible();
};
const closeSettings = async (page: Page) => {
	await page.keyboard.press("Escape");
	await expect(page.locator(".reader-look")).toHaveCount(0);
};
const choice = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });

declare global {
	interface Window {
		mostBookmarks: number;
	}
}

const membershipState = async (page: Page) =>
	page.evaluate(async () => {
		const userId = localStorage.getItem("librium:activeLocalUser");
		if (!userId) return null;
		const request = indexedDB.open(
			`librium:user:${encodeURIComponent(userId)}`,
		);
		const database: IDBDatabase = await new Promise((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const transaction = database.transaction("collectionBooks", "readonly");
		const all = transaction.objectStore("collectionBooks").getAll();
		const rows = await new Promise<
			Array<{ dirty: number; deletedAt?: number; syncedServerTime?: number }>
		>((resolve, reject) => {
			all.onsuccess = () => resolve(all.result);
			all.onerror = () => reject(all.error);
		});
		database.close();
		const row = rows[0];
		return row
			? {
					dirty: row.dirty,
					deleted: row.deletedAt !== undefined,
					serverTime: row.syncedServerTime ?? 0,
				}
			: null;
	});

const readerSettingsState = async (page: Page) =>
	page.evaluate(async () => {
		const userId = localStorage.getItem("librium:activeLocalUser");
		if (!userId) return null;
		const request = indexedDB.open(
			`librium:user:${encodeURIComponent(userId)}`,
		);
		const database: IDBDatabase = await new Promise((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const transaction = database.transaction("settings", "readonly");
		const get = transaction.objectStore("settings").get("reader");
		const row = await new Promise<
			| {
					theme: string;
					fontFamily: string;
					paragraphs?: string;
					dirtyFields: string[];
			  }
			| undefined
		>((resolve, reject) => {
			get.onsuccess = () => resolve(get.result);
			get.onerror = () => reject(get.error);
		});
		database.close();
		return row ?? null;
	});

const openCollectionPicker = async (page: Page) => {
	await cardFor(page).getByRole("button", { name: "Open menu" }).click();
	await page
		.locator(".book-menu")
		.getByRole("button", { name: "Add to collection…" })
		.click();
	await expect(
		page.getByRole("dialog", { name: "Add to collection" }),
	).toBeVisible();
};

const signInSecondDevice = async (context: BrowserContext, account = email) => {
	const page = await context.newPage();
	await page.goto("/sign-in");
	await page.getByPlaceholder("Email").fill(account);
	await page.getByPlaceholder("Password").fill(password);
	await page.getByRole("button", { name: "Sign in" }).click();
	await page.waitForURL("**/library", { timeout: 20_000 });
	return page;
};

test("two devices converge across settings, bookmark deletes, and stale collection operations", async ({
	page: deviceA,
	browser,
}) => {
	test.setTimeout(240_000);

	await deviceA.goto("/sign-up");
	await deviceA.getByPlaceholder("Name").fill("Durability Reader");
	await deviceA.getByPlaceholder("Email").fill(email);
	await deviceA.getByPlaceholder("Password").fill(password);
	await deviceA.getByRole("button", { name: "Create account" }).click();
	await deviceA.waitForURL("**/library", { timeout: 20_000 });
	await deviceA.goto("/import");
	await deviceA.locator('input[type="file"][accept*="epub"]').setInputFiles({
		name: "sync-durability.epub",
		mimeType: "application/epub+zip",
		buffer: Buffer.from(buildFixtureEpub(title)),
	});
	await expect(deviceA.locator(".import-item")).toHaveAttribute(
		"data-status",
		"done",
		{
			timeout: 30_000,
		},
	);

	const contextB = await browser.newContext();
	const deviceB = await signInSecondDevice(contextB);
	await Promise.all([openBook(deviceA), openBook(deviceB)]);

	// Different fields edited from the same starting snapshot must merge, not
	// overwrite one another as a whole settings object.
	await openSettings(deviceA);
	await choice(deviceA, "Sepia").click();
	await closeSettings(deviceA);
	await openSettings(deviceB);
	await choice(deviceB, "Atkinson").click();
	await choice(deviceB, "Indented").click();
	await closeSettings(deviceB);

	await expect(deviceB.locator("body")).toHaveAttribute("data-theme", "sepia", {
		timeout: 20_000,
	});
	await expect
		.poll(() => readerSettingsState(deviceA))
		.toEqual(
			expect.objectContaining({
				theme: "sepia",
				fontFamily: "clear",
				paragraphs: "indented",
				dirtyFields: [],
			}),
		);
	await openSettings(deviceA);
	await expect(choice(deviceA, "Atkinson")).toHaveAttribute(
		"aria-pressed",
		"true",
		{ timeout: 20_000 },
	);
	await expect(choice(deviceA, "Indented")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(choice(deviceA, "Sepia")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await closeSettings(deviceA);

	// A bookmark created on one device appears on the other; deleting there
	// must propagate back without resurrection after a reload.
	await deviceA.locator(".reader-bookmark-button").click();
	await expect(deviceA.locator(".reader-bookmark-notice")).toHaveText(
		/Bookmark added/,
	);
	// B watches the list during the rename: it must never show both names.
	await openPanel(deviceB, "Bookmarks");
	const editOnB = deviceB.getByRole("button", {
		name: "Name this bookmark",
		exact: true,
	});
	await expect(editOnB).toHaveCount(1, { timeout: 20_000 });
	await deviceB.evaluate(() => {
		window.mostBookmarks = 1;
		new MutationObserver(() => {
			const shown = [...document.querySelectorAll("button")].filter(
				(button) => button.getAttribute("aria-label") === "Name this bookmark",
			).length;
			window.mostBookmarks = Math.max(window.mostBookmarks, shown);
		}).observe(document.body, { childList: true, subtree: true });
	});
	await openPanel(deviceA, "Bookmarks");
	await deviceA
		.getByRole("button", { name: "Name this bookmark", exact: true })
		.click();
	await deviceA.getByLabel("Name of this bookmark").fill("Cross-device marker");
	await deviceA.getByRole("button", { name: "Save", exact: true }).click();
	await expect(
		deviceA.getByText("Cross-device marker", { exact: true }),
	).toBeVisible();
	await expect(
		deviceB.getByText("Cross-device marker", { exact: true }),
	).toBeVisible({
		timeout: 20_000,
	});
	expect(await deviceB.evaluate(() => window.mostBookmarks)).toBe(1);
	await deviceB
		.getByRole("button", { name: "Remove this bookmark", exact: true })
		.click();
	await expect(deviceB.getByText("No bookmarks yet")).toBeVisible();
	await openPanel(deviceA, "Bookmarks");
	await expect(deviceA.getByText("No bookmarks yet")).toBeVisible({
		timeout: 20_000,
	});
	await deviceA.reload();
	await openPanel(deviceA, "Bookmarks");
	await expect(deviceA.getByText("No bookmarks yet")).toBeVisible();

	await Promise.all([deviceA.goto("/library"), deviceB.goto("/library")]);
	await Promise.all([
		expect(cardFor(deviceA)).toBeVisible({ timeout: 20_000 }),
		expect(cardFor(deviceB)).toBeVisible({ timeout: 20_000 }),
	]);

	await openCollectionPicker(deviceA);
	await deviceA.getByPlaceholder("New collection…").fill("Resilient shelf");
	await deviceA.getByRole("button", { name: "Create" }).click();
	await deviceA.getByRole("button", { name: "Done", exact: true }).click();
	await expect
		.poll(() => membershipState(deviceA))
		.toEqual(expect.objectContaining({ dirty: 0, deleted: false }));

	// Wait until B has observed the original membership, then queue a remove
	// offline. A performs a remove + intentional re-add while B is stale.
	await openCollectionPicker(deviceB);
	const collectionB = deviceB.getByRole("dialog").getByRole("button", {
		name: /Resilient shelf/,
	});
	await expect(collectionB.locator(".menu-check svg")).toHaveCount(1, {
		timeout: 20_000,
	});
	await deviceB.getByRole("button", { name: "Done", exact: true }).click();
	await contextB.setOffline(true);
	await openCollectionPicker(deviceB);
	await collectionB.click();
	await expect(collectionB.locator(".menu-check svg")).toHaveCount(0);
	await deviceB.getByRole("button", { name: "Done", exact: true }).click();

	await openCollectionPicker(deviceA);
	const collectionA = deviceA.getByRole("dialog").getByRole("button", {
		name: /Resilient shelf/,
	});
	await collectionA.click();
	await expect(collectionA.locator(".menu-check svg")).toHaveCount(0);
	await expect
		.poll(() => membershipState(deviceA))
		.toEqual(expect.objectContaining({ dirty: 0, deleted: true }));
	await collectionA.click();
	await expect(collectionA.locator(".menu-check svg")).toHaveCount(1);
	await deviceA.getByRole("button", { name: "Done", exact: true }).click();
	await expect
		.poll(() => membershipState(deviceA))
		.toEqual(expect.objectContaining({ dirty: 0, deleted: false }));

	// B's stale remove is rejected on reconnect because it never observed A's
	// later re-add. Both devices converge to present, including after reload.
	await contextB.setOffline(false);
	await openCollectionPicker(deviceB);
	await expect(collectionB.locator(".menu-check svg")).toHaveCount(1, {
		timeout: 20_000,
	});
	await deviceB.getByRole("button", { name: "Done", exact: true }).click();
	await deviceB.reload();
	await expect(cardFor(deviceB)).toBeVisible({ timeout: 20_000 });
	await openCollectionPicker(deviceB);
	await expect(collectionB.locator(".menu-check svg")).toHaveCount(1);

	await contextB.close();
});

test("what was read offline is sent by the library after the app was closed", async ({
	page: deviceA,
	browser,
}) => {
	test.setTimeout(90_000);
	const name = "Closed Offline";
	const account = await openNewBook(deviceA, name);
	const contextB = await browser.newContext();
	const deviceB = await signInSecondDevice(contextB, account);
	await expect(deviceB.locator(".scene-now")).toContainText(name);

	const contextA = deviceA.context();
	await contextA.setOffline(true);
	await chooseChapter(deviceA, 2);
	await expect(chapterLine(deviceA)).toHaveAttribute(
		"aria-valuetext",
		/Chapter III/,
	);
	await deviceA.locator(".reader-bookmark-button").click();
	await expect(deviceA.locator(".reader-bookmark-notice")).toHaveText(
		/Bookmark added/,
	);
	// The app is closed, and with it what was on its way.
	await deviceA.waitForTimeout(700);
	await deviceA.close();
	await contextA.setOffline(false);
	const again = await contextA.newPage();
	await again.goto("/library");
	await expect(again.locator(".scene-now")).toContainText("Chapter III");

	// B sees how far it is, and then the exact place with its bookmark.
	const percent = await again.locator(".scene-now").textContent();
	const read = /\d+% read/.exec(percent ?? "")?.[0] ?? "nothing";
	await expect(deviceB.locator(".scene-now")).toContainText(read, {
		timeout: 20_000,
	});
	await deviceB.getByRole("link", { name: /Read on/ }).click();
	await expect(chapterLine(deviceB)).toHaveAttribute(
		"aria-valuetext",
		/Chapter III/,
		{ timeout: 20_000 },
	);
	await openPanel(deviceB, "Bookmarks");
	await expect(
		deviceB.getByRole("button", { name: "Name this bookmark", exact: true }),
	).toHaveCount(1, { timeout: 20_000 });
	await contextB.close();
});

test("a place saved while the words are counted gets its percentage", async ({
	page: deviceA,
	browser,
}) => {
	test.setTimeout(60_000);
	const name = "Counted Later";
	const account = await openNewBook(deviceA, name);
	// At once, and then nobody turns a page.
	await chooseChapter(deviceA, 1);
	const where = deviceA.locator(".reader-where");
	await expect(where).toContainText("min left", { timeout: 15_000 });
	const percent = /\d+%/.exec((await where.textContent()) ?? "")?.[0];
	// Not the second of three chapters, but how long the first is.
	expect(percent).not.toBe("33%");

	const contextB = await browser.newContext();
	const deviceB = await signInSecondDevice(contextB, account);
	await expect(deviceB.locator(".scene-now")).toContainText(`${percent} read`, {
		timeout: 10_000,
	});
	await contextB.close();
});
