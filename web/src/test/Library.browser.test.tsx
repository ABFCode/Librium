import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { api } from "../../convex/_generated/api";
import { Library } from "../components/LibraryView";
import { forgetCovers } from "../lib/covers";
import { db } from "../lib/db";
import { forgetKept } from "../lib/keep";
import { pickBook } from "../lib/openBook/picked";

const books = [
	{
		_id: "book1",
		title: "Alice in Wonderland",
		author: "Lewis Carroll",
		series: "Wonder Saga",
		seriesIndex: "1",
		createdAt: 1,
		updatedAt: 1,
	},
	{
		_id: "book2",
		title: "Zen and the Art",
		author: "Robert Pirsig",
		createdAt: 2,
		updatedAt: 2,
	},
];

const progressEntries = [
	{
		bookId: "book1",
		lastSectionId: null,
		lastSectionTitle: null,
		lastSectionIndex: 0,
		totalSections: 10,
		progress: 0.1,
		status: "abandoned",
		statusEditedAt: 5,
		updatedAt: 10,
	},
	{
		bookId: "book2",
		lastSectionId: null,
		lastSectionTitle: null,
		lastSectionIndex: 9,
		totalSections: 10,
		progress: 1,
		status: null,
		statusEditedAt: null,
		updatedAt: 20,
	},
];

const coverUrls = {
	book1: null,
	book2: null,
};

const remoteCollections = [
	{
		_id: "colA",
		clientKey: "ck-colA",
		name: "Favorites",
		createdAt: 1,
		updatedAt: 1,
	},
];

const remoteMemberships = [
	{
		_id: "memA",
		collectionId: "colA",
		bookId: "book1",
		clientKey: "ck-memA",
		createdAt: 1,
		updatedAt: 1,
	},
];

// `api` is a proxy (anyApi); references aren't identity-stable across accesses,
// so match on the resolved function name instead of `===`.
const nameOf = (ref: unknown) => getFunctionName(ref as never);
const useQueryMock = vi.fn((query: unknown) => {
	const name = nameOf(query);
	if (name === nameOf(api.books.listByOwner)) {
		return books;
	}
	if (name === nameOf(api.userBooks.listByUser)) {
		return progressEntries;
	}
	if (name === nameOf(api.books.getCoverUrls)) {
		return coverUrls;
	}
	if (name === nameOf(api.collections.listByUser)) {
		return remoteCollections;
	}
	if (name === nameOf(api.collections.listMembershipsByUser)) {
		return remoteMemberships;
	}
	return undefined;
});

const client = { mutation: vi.fn() };
const action = vi.fn();
const renderedTitle = vi.fn();
vi.mock("convex/react", () => ({
	useConvexAuth: () => ({ isAuthenticated: true }),
	useQuery: (query: unknown) => useQueryMock(query),
	useMutation: () => vi.fn(),
	useAction: () => action,
	useConvex: () => client,
}));

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		...props
	}: {
		children: ReactNode;
		className?: string;
	}) => {
		if (props.className === "book-title") renderedTitle(children);
		return <a {...props}>{children}</a>;
	},
	createFileRoute: () => () => ({}),
}));

vi.mock("../components/RequireAuth", () => ({
	RequireAuth: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const cardTitles = (screen: { container: HTMLElement }) =>
	[...screen.container.querySelectorAll(".book-title")].map(
		(el) => el.textContent,
	);

describe("Library", () => {
	beforeEach(async () => {
		forgetKept();
		forgetCovers();
		pickBook(null);
		localStorage.clear();
		useQueryMock.mockClear();
		// The component's sync hooks and reconcile pass write to the real
		// (per-origin, shared across test files) IndexedDB — start clean.
		await Promise.all([
			db.books.clear(),
			db.progress.clear(),
			db.bookStatus.clear(),
			db.collections.clear(),
			db.collectionBooks.clear(),
		]);
	});

	it.each(["covers", "list"])(
		"redraws only the changed book in %s on a fresh library snapshot",
		async (view) => {
			localStorage.setItem("library:view", view);
			const base = useQueryMock.getMockImplementation();
			let rows = Array.from({ length: 40 }, (_, i) => ({
				...books[1],
				_id: `id${i}`,
				title: `Book ${i}`,
			}));
			let entries = progressEntries;
			useQueryMock.mockImplementation((query) => {
				if (nameOf(query) === nameOf(api.books.listByOwner)) return rows;
				if (nameOf(query) === nameOf(api.userBooks.listByUser)) return entries;
				return base?.(query);
			});
			try {
				const screen = await render(<Library />);
				await expect.poll(() => cardTitles(screen)).toHaveLength(40);
				renderedTitle.mockClear();
				rows = rows.map((row, i) => ({
					...row,
					title: i === 4 ? "Changed" : row.title,
				}));
				entries = [...entries];
				await screen.rerender(<Library />);
				expect(cardTitles(screen)).toContain("Changed");
				expect(renderedTitle.mock.calls).toEqual([["Changed"]]);
			} finally {
				if (base) useQueryMock.mockImplementation(base);
			}
		},
	);

	it("filters the library by search query", async () => {
		const screen = await render(<Library />);
		await screen.getByPlaceholder("Find a book").fill("alice");

		const cards = screen.container.querySelectorAll(".book-card");
		expect(cards.length).toBe(1);
		// The title renders in both the no-cover placeholder and the meta line —
		// assert on the meta line specifically.
		expect(screen.container.querySelector(".book-title")?.textContent).toBe(
			"Alice in Wonderland",
		);
	});

	it("exposes the full title on hover for the clamped card title", async () => {
		// The two-line clamp itself is stylesheet-driven (library.css) and is
		// checked against real CSS in e2e; here we pin the hover affordance.
		const screen = await render(<Library />);
		const title = screen.container.querySelector(".book-title");
		expect(title?.getAttribute("title")).toBe(title?.textContent);
	});

	it("remembers the sort order", async () => {
		const screen = await render(<Library />);
		// The last one added comes first until told otherwise.
		expect(cardTitles(screen)[0]).toBe("Zen and the Art");
		await screen.getByRole("button", { name: /^Sort by/ }).click();
		await screen.getByRole("button", { name: "Title", exact: true }).click();
		expect(cardTitles(screen)[0]).toBe("Alice in Wonderland");
		expect(localStorage.getItem("library:order")).toBe("title");
	});

	it("shows the same books as a list", async () => {
		const screen = await render(<Library />);
		await screen.getByRole("button", { name: "List" }).click();
		expect(screen.container.querySelectorAll("tr.book-card").length).toBe(2);
		expect(localStorage.getItem("library:view")).toBe("list");
	});

	it("looks through every shelf when searching", async () => {
		const screen = await render(<Library />);
		await screen.getByRole("button", { name: /^Finished/ }).click();
		await screen.getByPlaceholder("Find a book").fill("carroll");
		expect(cardTitles(screen)).toEqual(["Alice in Wonderland"]);

		await screen.getByPlaceholder("Find a book").fill("nobody");
		await expect
			.element(screen.getByText('No book matches "nobody".'))
			.toBeVisible();
		// Choosing a shelf ends the search.
		await screen.getByRole("button", { name: /^All books/ }).click();
		expect(cardTitles(screen)).toHaveLength(2);
	});

	it("filters by status shelf tabs", async () => {
		const screen = await render(<Library />);

		// book1 has an explicit "abandoned" (Dropped); book2 derives "finished" (100%).
		await screen.getByRole("button", { name: /^Dropped/ }).click();
		expect(cardTitles(screen)).toEqual(["Alice in Wonderland"]);

		await screen.getByRole("button", { name: /^Finished/ }).click();
		expect(cardTitles(screen)).toEqual(["Zen and the Art"]);

		await screen.getByRole("button", { name: /^All books/ }).click();
		expect(screen.container.querySelectorAll(".book-card").length).toBe(2);
		// The open shelf persists.
		expect(localStorage.getItem("library:shelf")).toBe("all");
	});

	it("filters to books stored on this device", async () => {
		await db.books.put({
			bookId: "book1",
			title: "Alice in Wonderland",
			author: "Lewis Carroll",
			sectionCount: 10,
			parserVersion: "0.1.1",
			addedAt: Date.now(),
		});
		const screen = await render(<Library />);

		await screen.getByRole("button", { name: /^On this device/ }).click();
		await expect
			.poll(() => screen.container.querySelectorAll(".book-card").length)
			.toBe(1);
		expect(cardTitles(screen)).toEqual(["Alice in Wonderland"]);
	});

	it("groups by series under the Series sort", async () => {
		const screen = await render(<Library />);
		await screen.getByRole("button", { name: /^Sort by/ }).click();
		await screen.getByRole("button", { name: "Series" }).click();

		const headings = [...screen.container.querySelectorAll(".book-group")].map(
			(el) => el.textContent?.replace(/\d+$/, "").trim(),
		);
		expect(headings).toEqual(["Wonder Saga", "Other books"]);
	});

	it("opens per-book reading history from the card menu", async () => {
		const screen = await render(<Library />);
		const targetCard = Array.from(
			screen.container.querySelectorAll<HTMLElement>(".book-card"),
		).find((card) => card.textContent?.includes("Alice in Wonderland"));
		expect(targetCard).toBeDefined();
		await targetCard
			?.querySelector<HTMLButtonElement>(".book-menu-shell > button")
			?.click();
		await screen.getByRole("button", { name: "Reading history…" }).click();

		await expect
			.element(screen.getByRole("dialog", { name: "Reading history" }))
			.toBeVisible();
		await expect
			.element(
				screen
					.getByRole("dialog", { name: "Reading history" })
					.getByText("Alice in Wonderland"),
			)
			.toBeVisible();
	});

	it("filters by collection", async () => {
		const screen = await render(<Library />);

		// The merge pass adopts the remote collection + membership into Dexie —
		// an async reconcile, so poll generously (the default ~1s races under
		// the parallel browser suite and flaked in CI).
		await expect
			.poll(() => !!screen.container.textContent?.includes("Favorites"), {
				timeout: 5000,
			})
			.toBe(true);
		await screen.getByRole("button", { name: /Favorites/ }).click();

		await expect
			.poll(() => screen.container.querySelectorAll(".book-card").length, {
				timeout: 5000,
			})
			.toBe(1);
		expect(cardTitles(screen)).toEqual(["Alice in Wonderland"]);
	});

	it("is there at once, as it was, when someone comes back", async () => {
		const first = await render(<Library />);
		await expect.poll(() => cardTitles(first).length).toBeGreaterThan(1);
		const titles = cardTitles(first);
		const heading = first.getByRole("heading", { level: 1 }).element();
		const open = heading.textContent;
		await first.unmount();

		// The server hasn't answered yet.
		const base = useQueryMock.getMockImplementation();
		useQueryMock.mockImplementation(() => undefined);
		const again = await render(<Library />);
		expect(cardTitles(again)).toEqual(titles);
		expect(again.container.querySelector("h1")?.textContent).toBe(open);
		expect(again.container.querySelector(".book-placeholder")).toBeNull();
		if (base) {
			useQueryMock.mockImplementation(base);
		}
	});

	it("keeps the server's order right after the page is opened again", async () => {
		const first = await render(<Library />);
		await expect.poll(() => cardTitles(first).length).toBeGreaterThan(1);
		const titles = cardTitles(first);
		await expect.poll(() => db.answers.count()).toBeGreaterThan(1);
		await first.unmount();

		// Everything in memory is gone, and the server hasn't answered. What this
		// device itself knows would be in another order.
		forgetKept();
		const seen = new Set<string>();
		const base = useQueryMock.getMockImplementation();
		useQueryMock.mockImplementation(() => undefined);
		const again = await render(<Library />);
		const watch = new MutationObserver(() => {
			seen.add(cardTitles(again).join());
		});
		watch.observe(again.container, { childList: true, subtree: true });
		// They may have been there before anyone watched.
		seen.add(cardTitles(again).join());
		await expect.poll(() => cardTitles(again)).toEqual(titles);
		watch.disconnect();
		seen.delete("");
		expect([...seen]).toEqual([titles.join()]);
		if (base) {
			useQueryMock.mockImplementation(base);
		}
	});

	it("shows how much of the text was read, also for places from before", async () => {
		// The second entry is nearly the whole book.
		const words = [950, 98_950, 0];
		await db.contents.put({
			bookId: "book2",
			chapters: words.map((_, i) => ({ title: `${i}`, orderIndex: i })),
			words,
		});
		await db.progress.put({
			bookId: "book2",
			sectionIndex: 1,
			blockIndex: 4,
			blockOffset: 0,
			sectionFraction: 0.25,
			editedAt: 20,
			dirty: 0,
			syncedServerTime: 20,
		});
		const base = useQueryMock.getMockImplementation();
		const zen = { ...progressEntries[1], lastSectionIndex: 1, progress: 0.42 };
		useQueryMock.mockImplementation((query: unknown) =>
			nameOf(query) === nameOf(api.userBooks.listByUser)
				? [{ ...progressEntries[0], lastBookFraction: 0.33 }, zen]
				: base?.(query),
		);
		localStorage.setItem("library:view", "list");
		const screen = await render(<Library />);
		await screen.getByRole("button", { name: /^All books/ }).click();
		const shown = () =>
			[...screen.container.querySelectorAll(".book-row-progress")].map(
				(cell) => cell.textContent,
			);
		// The first from another device: this one never had the book.
		await expect
			.poll(() => shown().sort(), { timeout: 6000 })
			.toEqual(["26%", "33%"]);
		expect(await db.progress.get("book2")).toMatchObject({ dirty: 0 });
		if (base) {
			useQueryMock.mockImplementation(base);
		}
	});

	it("offers the book being read first, and opens another", async () => {
		await db.books.put({
			bookId: "book3",
			title: "Middle Earth",
			sectionCount: 10,
			parserVersion: "0.1.1",
			addedAt: Date.now(),
		});
		await db.sections.put({
			bookId: "book3",
			orderIndex: 5,
			title: "The Half-Way House",
			depth: 0,
		});
		const reading = { ...books[1], _id: "book3", title: "Middle Earth" };
		const other = { ...books[1], _id: "book4", title: "Started Book" };
		const entry = (bookId: string, lastSectionIndex: number) => ({
			...progressEntries[1],
			bookId,
			lastSectionIndex,
			progress: lastSectionIndex / 10,
		});
		const base = useQueryMock.getMockImplementation();
		useQueryMock.mockImplementation((query: unknown) => {
			const name = nameOf(query);
			if (name === nameOf(api.books.listByOwner)) {
				return [...books, reading, other];
			}
			if (name === nameOf(api.userBooks.listByUser)) {
				return [...progressEntries, entry("book3", 5), entry("book4", 1)];
			}
			return base?.(query);
		});
		// Without a size there is nothing to put a picture in.
		const style = document.head.appendChild(document.createElement("style"));
		style.textContent = ".own-book { width: 300px; height: 100px }";
		const screen = await render(<Library />);
		const title = screen.getByRole("heading", { level: 1 });
		await expect.element(title).toHaveTextContent("Middle Earth");
		// The chapter's own name, because this device has it.
		await expect.element(screen.getByText("The Half-Way House")).toBeVisible();
		await expect
			.element(screen.getByText("50% read", { exact: true }))
			.toBeVisible();
		// The picture shows how far along the book is.
		const picture = () =>
			[...screen.container.querySelectorAll<HTMLImageElement>(".scene img")]
				.at(-1)
				?.getAttribute("src");
		await expect.poll(picture).toContain("strip-2-");

		await screen.getByRole("button", { name: /^Started Book/ }).click();
		await expect.element(title).toHaveTextContent("Started Book");
		await expect.poll(picture).toContain("strip-0-");
		style.remove();
		if (base) {
			useQueryMock.mockImplementation(base);
		}
	});
});
