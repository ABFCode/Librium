import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "vitest-browser-react";
import { useImportFlow } from "../hooks/useImportFlow";
import { type Importer, ImportQueue, importQueue } from "../lib/importQueue";

vi.mock("convex/react", () => ({
	useConvexAuth: () => ({ isAuthenticated: true }),
	useMutation: () => vi.fn(),
	useAction: () => vi.fn(),
	useQuery: () => [],
	useConvex: () => ({ query: vi.fn() }),
}));

const file = (name: string, lastModified = 1) =>
	new File(["not really a book"], name, { lastModified });

describe("useImportFlow", () => {
	beforeEach(() => importQueue.reset());

	it("turns away what isn't a book, and says so", async () => {
		const { result, act } = await renderHook(() => useImportFlow());
		await act(() => result.current.addFiles([file("cover.jpg")]));
		expect(result.current.items).toHaveLength(0);
		expect(result.current.error).toBe(
			"Only EPUB, .txt, and .md files are supported.",
		);
	});

	it("starts by itself, and names the files that can't be read", async () => {
		const { result, act } = await renderHook(() => useImportFlow());
		await act(() =>
			result.current.addFiles([file("a.epub"), file("cover.jpg")]),
		);
		expect(result.current.error).toBeNull();
		await expect
			.poll(() => result.current.items.map((item) => item.status))
			.toEqual(["failed"]);
		expect(result.current.items[0].error).toBeTruthy();
	});
});

describe("import queue", () => {
	// Each file waits until the test lets it through.
	const setUp = () => {
		const queue = new ImportQueue();
		const started: string[] = [];
		const finish = new Map<string, (error?: Error) => void>();
		const importer: Importer = ({ name }, onSaved) =>
			new Promise((resolve, reject) => {
				started.push(name);
				finish.set(name, (error) => {
					if (error) {
						reject(error);
						return;
					}
					onSaved({ bookId: `id-${name}`, title: name, chapters: 3 });
					resolve({});
				});
			});
		let isSameOwner = true;
		queue.open("me");
		return {
			queue,
			started,
			add: (...files: File[]) => queue.add(files, importer, () => isSameOwner),
			retry: (id: string) => queue.retry(id, importer, () => isSameOwner),
			finish: async (name: string, error?: Error) => {
				await expect.poll(() => finish.has(name)).toBe(true);
				finish.get(name)?.(error);
				finish.delete(name);
				await new Promise((resolve) => setTimeout(resolve));
			},
			signOut: () => {
				isSameOwner = false;
			},
			statuses: () =>
				queue.getItems().map((item) => `${item.file.name} ${item.status}`),
		};
	};

	it("adds one at a time, and takes more while it runs", async () => {
		const { add, finish, started, statuses } = setUp();
		add(file("a.epub"), file("b.txt"));
		expect(started).toEqual(["a.epub"]);
		add(file("c.md"));
		await finish("a.epub");
		await finish("b.txt");
		await finish("c.md");
		expect(started).toEqual(["a.epub", "b.txt", "c.md"]);
		expect(statuses()).toEqual(["a.epub done", "b.txt done", "c.md done"]);
	});

	it("doesn't add the same file twice", async () => {
		const { add, statuses } = setUp();
		add(file("a.epub"), file("a.epub"));
		add(file("a.epub"));
		expect(statuses()).toEqual(["a.epub importing"]);
		// The same name with other contents is another file.
		add(file("a.epub", 2));
		expect(statuses()).toHaveLength(2);
	});

	it("skips a file removed while it waits, and takes it back later", async () => {
		const { queue, add, finish, started, statuses } = setUp();
		add(file("a.epub"), file("b.epub"));
		// One that has started is not abandoned half-way.
		queue.remove(queue.getItems().map((item) => item.id));
		expect(statuses()).toEqual(["a.epub importing"]);
		add(file("b.epub"));
		await finish("a.epub");
		await finish("b.epub");
		expect(started).toEqual(["a.epub", "b.epub"]);
	});

	it("carries on after a bad file, which can be tried again", async () => {
		const { queue, add, retry, finish, statuses } = setUp();
		add(file("bad.epub"), file("good.epub"));
		await finish("bad.epub", new Error("Broken"));
		await finish("good.epub");
		expect(queue.getItems()[0].error).toBe("Broken");
		retry(queue.getItems()[0].id);
		await finish("bad.epub");
		expect(statuses()).toEqual(["bad.epub done", "good.epub done"]);
	});

	it("knows which book it is still backing up", async () => {
		const queue = new ImportQueue();
		let finish = () => {};
		queue.open("me");
		queue.add(
			[file("a.epub")],
			(_, onSaved) => {
				onSaved({ bookId: "book", title: "A", chapters: 1 });
				return new Promise((resolve) => {
					finish = () => resolve({});
				});
			},
			() => true,
		);
		expect(queue.isImporting("book")).toBe(true);
		finish();
		await expect.poll(() => queue.isImporting("book")).toBe(false);
	});

	it("never carries files over to another account", async () => {
		const { queue, add, finish, signOut, started } = setUp();
		add(file("mine.epub"), file("also-mine.epub"));
		signOut();
		await finish("mine.epub");
		expect(started).toEqual(["mine.epub"]);
		expect(queue.getItems()).toHaveLength(0);

		const other = setUp();
		other.add(file("mine.epub"));
		other.queue.open("someone else");
		expect(other.queue.getItems()).toHaveLength(0);
	});

	it("keeps going when the page is opened again, and starts clean after", async () => {
		const { queue, add, finish, statuses } = setUp();
		add(file("a.epub"));
		queue.open("me");
		expect(statuses()).toEqual(["a.epub importing"]);
		await finish("a.epub");
		queue.open("me");
		expect(statuses()).toEqual([]);
	});

	describe("a newer file of a book that is here", () => {
		const older = {
			bookId: "here",
			title: "A novel",
			chapters: { before: 3, after: 5 },
		};
		const ask = async () => {
			const queue = new ImportQueue();
			const added: string[] = [];
			const importer: Importer = async ({ name }, onSaved, isNew) => {
				if (name === "newer.epub" && !isNew) {
					return { older };
				}
				added.push(name);
				onSaved({ bookId: `id-${name}`, title: name, chapters: 5 });
				return {};
			};
			queue.open("me");
			queue.add([file("newer.epub"), file("other.epub")], importer, () => true);
			const item = () => queue.getItems()[0];
			await expect.poll(() => queue.getItems()[1]?.status).toBe("done");
			return { queue, added, importer, item };
		};

		it("is asked about, and holds nothing up", async () => {
			const { queue, added, item } = await ask();
			expect(added).toEqual(["other.epub"]);
			expect(item()).toMatchObject({ status: "asked", older });
			// Someone can look at another page before they answer.
			queue.open("me");
			expect(item()).toMatchObject({ status: "asked" });
			queue.open("someone else");
			expect(queue.getItems()).toHaveLength(0);
		});

		it("can be a book of its own", async () => {
			const { queue, added, importer, item } = await ask();
			queue.addAsNew(item().id, importer, () => true);
			await expect.poll(() => item().status).toBe("done");
			expect(added).toEqual(["other.epub", "newer.epub"]);
			expect(item().saved?.bookId).toBe("id-newer.epub");
		});

		it("leads to the book that was updated", async () => {
			const { queue, item } = await ask();
			queue.setUpdated(item().id);
			expect(item()).toMatchObject({
				status: "done",
				saved: { bookId: "here", title: "A novel", chapters: 5 },
			});
		});

		it("can be taken away again", async () => {
			const { queue, item } = await ask();
			queue.remove([item().id]);
			expect(queue.getItems().map(({ status }) => status)).toEqual(["done"]);
		});
	});
});
