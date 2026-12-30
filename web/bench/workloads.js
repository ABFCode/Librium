import { liveQuery } from "dexie";
import { addShares, readBook } from "../src/lib/bookText";
import { chapterAt } from "../src/lib/chapters";
import {
	fetchCovers,
	forgetCovers,
	knownCovers,
	saveCovers,
} from "../src/lib/covers";
import {
	db,
	removeDownloads,
	removeLocalContent,
	saveImportedBook,
} from "../src/lib/db";
import { parseEpubToPayload } from "../src/lib/epub";
import { findHighlight } from "../src/lib/highlights";
import {
	addCollectionBooks,
	mergeShelf,
	mergeStatuses,
} from "../src/lib/librarySync";
import {
	mergeBookmarks,
	mergeCollections,
	mergeMemberships,
	mergeRows,
} from "../src/lib/mergeRows";
import { progressAt } from "../src/lib/progress";
import { findAnchor } from "../src/lib/readerAnchors";
import { readerStart } from "../src/lib/readerStart";
import { sendHighlight } from "../src/lib/sendWaiting";
import { SyncPushQueue } from "../src/lib/syncPushQueue";
import { listedBook } from "../src/test/listedBook";

async function measure(name, fn, setup = () => {}, samples = 7) {
	const times = [];
	let result;
	for (let i = 0; i <= samples; i++) {
		await setup();
		const start = performance.now();
		result = await fn();
		times.push(performance.now() - start);
	}
	console.log(
		name,
		times
			.slice(1)
			.sort((a, b) => a - b)
			[Math.floor(samples / 2)].toFixed(2),
	);
	return result;
}
export async function library() {
	const remote = Array.from({ length: 500 }, (_, i) => ({
		bookId: String(i),
		status: "reading",
		statusUpdatedAt: 10,
	}));
	let local = [];
	const merge = () => mergeStatuses(db, remote, local);
	await measure("500 statuses (new)", merge, () => db.bookStatus.clear());
	local = await db.bookStatus.toArray();
	await measure("500 statuses (unchanged)", merge);
	const books = remote.map(({ bookId }) => ({
		_id: bookId,
		title: `Book ${bookId}`,
		sectionCount: 3,
		updatedAt: 1,
	}));
	await measure(
		"500 shelf inserts",
		() => mergeShelf(db, books, []),
		() => db.books.clear(),
	);
	const container = document.createElement("div");
	container.style.cssText = "height:300px;overflow:auto;position:relative";
	container.innerHTML = Array.from(
		{ length: 3000 },
		(_, i) => `<p data-chunk-index="${i}"><span>Paragraph ${i}</span></p>`,
	).join("");
	document.body.append(container);
	const range = {
		shown: Array.from({ length: 3000 }, (_, i) => i),
		from: 0,
		to: 3000,
		hasStart: true,
		hasEnd: true,
	};
	const max = container.scrollHeight - container.clientHeight;
	await measure("100 position saves (3000 blocks)", () => {
		for (let i = 1; i <= 100; i++) {
			container.scrollTop = (i * max) / 100;
			if (findAnchor(container, container.scrollTop, range).blockIndex < 1)
				throw Error("bad position");
		}
	});
	container.remove();
	const bookIds = books.map((book) => book._id);
	await measure(
		"add 500 books to collection",
		() => addCollectionBooks(db, "test", bookIds),
		() => db.collectionBooks.clear(),
		3,
	);
	const statuses = Array.from({ length: 2000 }, (_, i) => ({
		bookId: String(i),
		dirty: i === 0 ? 1 : 0,
		status: "reading",
		editedAt: 1,
	}));
	await db.bookStatus.bulkPut(statuses);
	const keys = await measure("one pending status in 2000", () =>
		db.bookStatus.where("dirty").equals(1).primaryKeys(),
	);
	if (keys.length !== 1 || keys[0] !== "0")
		throw Error("incorrect pending status");
	const input = {
		bookId: "sample",
		title: "Sample",
		images: [],
		sections: Array.from({ length: 1000 }, (_, orderIndex) => ({
			orderIndex,
			title: String(orderIndex),
			depth: 0,
			blocks: [],
		})),
	};
	await measure(
		"remove download with 1000 sections",
		() => removeLocalContent(input.bookId),
		() => saveImportedBook(input),
		3,
	);
}

export async function sync() {
	const remote = Array.from({ length: 500 }, (_, i) => ({
		_id: `server${i}`,
		clientKey: `key${i}`,
		createdAt: 1,
		updatedAt: 10,
	}));
	const collections = remote.map((row) => ({ ...row, name: row.clientKey }));
	const memberships = remote.map((row, i) => ({
		...row,
		bookId: String(i),
		collectionId: "server0",
	}));
	const bookmarks = remote.map((row, i) => ({
		...row,
		sectionIndex: i,
		blockIndex: 0,
		offset: 0,
	}));
	const take = ({ sectionIndex }) => ({
		bookId: "book",
		sectionIndex,
		fromBlock: 0,
		toBlock: 0,
		fromOffset: 0,
		toOffset: 4,
		text: "Rain",
		color: "amber",
	});
	const insert = async (table, fn) => {
		await measure(`500 new ${table.name}`, fn, () => table.clear(), 3);
		if ((await table.count()) !== 500) throw Error(table.name);
	};
	await insert(db.collections, () => mergeCollections(db, collections, []));
	const shelves = await db.collections.toArray();
	await insert(db.collectionBooks, () =>
		mergeMemberships(db, memberships, [], shelves),
	);
	const local = await db.collectionBooks.toArray();
	const removed = memberships.map((row) => ({
		...row,
		deletedAt: 20,
		updatedAt: 20,
	}));
	await measure(
		"500 removed memberships",
		() => mergeMemberships(db, removed, local, shelves),
		() => db.collectionBooks.bulkPut(local),
		3,
	);
	if ((await db.collectionBooks.toArray()).some((row) => row.deletedAt !== 20))
		throw Error("removal");
	await insert(db.bookmarks, () => mergeBookmarks(db, bookmarks, [], "book"));
	await insert(db.highlights, () =>
		mergeRows(db.highlights, bookmarks, [], take),
	);

	const edits = (await db.highlights.toArray())
		.slice(0, 150)
		.map((row) => ({ ...row, editedAt: 11, dirty: 1 }));
	await measure(
		"push 150 highlights and drain queue",
		pushHighlights,
		() => db.highlights.bulkPut(edits),
		3,
	);

	const places = memberships.map(({ bookId }) => ({
		bookId,
		sectionIndex: 1,
		blockIndex: 0,
		blockOffset: 0,
		editedAt: 1,
		dirty: 0,
		syncedServerTime: 1,
	}));
	await db.progress.bulkPut(places);
	await measure(
		"500 old places without downloads",
		() => addShares(),
		undefined,
		3,
	);
	await db.contents.bulkPut(
		places.map(({ bookId }) => ({
			bookId,
			chapters: [
				{ title: "First", orderIndex: 0 },
				{ title: "Next", orderIndex: 1 },
			],
			words: [100, 100],
		})),
	);
	await measure(
		"500 old places with chapter counts",
		() => addShares(),
		() => db.progress.bulkPut(places),
		3,
	);
	if ((await db.progress.toArray()).some((row) => row.bookFraction !== 0.5))
		throw Error("progress");
	await measure("500 current places", () => addShares());
}

export async function reader() {
	const sections = Array.from({ length: 3000 }, (_, orderIndex) => ({
		orderIndex,
		title: `Chapter ${orderIndex}`,
		depth: 0,
	}));
	const words = sections.map(() => 1500);

	await measure("10000 progress calculations (3000 chapters)", () => {
		const at = progressAt(sections, words);
		let sum = 0;
		for (let i = 0; i < 10000; i++) sum += at((i % 1000) * 3, 0.5);
		if (sum < 4990 || sum > 5010) throw Error("progress");
	});
	await measure("10000 chapter lookups (3000 chapters)", () => {
		for (let i = 0; i < 10000; i++)
			if (chapterAt(sections, (i % 1000) * 3, 0) !== (i % 1000) * 3)
				throw Error("chapter");
	});
	const paragraph = (text) => ({
		kind: "paragraph",
		inlines: [{ kind: "text", text }],
	});
	const blocks = Array.from({ length: 1000 }, (_, i) =>
		paragraph(`A paragraph of the story. ${i}`),
	);
	await measure("100 displaced highlights (1000 paragraphs)", () => {
		for (let i = 500; i < 600; i++) {
			const found = findHighlight(blocks, {
				fromBlock: i - 1,
				toBlock: i - 1,
				fromOffset: 0,
				toOffset: 29,
				text: `A paragraph of the story. ${i}`,
			});
			if (found?.fromBlock !== i) throw Error("highlight");
		}
	});
	const bookId = "novel";
	await saveImportedBook({
		bookId,
		title: "Novel",
		images: [],
		sections: sections.map((row) => ({ ...row, blocks: blocks.slice(0, 5) })),
	});
	await measure("open locally (3000 chapters)", async () => {
		const started = await readerStart(bookId);
		if (started?.blocks.length !== 5 || started.chapters.length !== 3000)
			throw Error("start");
	});
	await measure(
		"read 3000 short sections for search",
		async () => {
			let count = 0;
			await readBook(bookId, sections, 100, (texts) => {
				count += texts.flat().length;
				return true;
			});
			if (count !== 15000) throw Error("read");
		},
		undefined,
		3,
	);
	const bytes = listedBook(
		{
			a: sections
				.map(
					({ orderIndex: i, title }) =>
						`<h1 id="s${i}">${title}</h1><p>The story continues.</p>`,
				)
				.join(""),
		},
		sections.map(({ orderIndex: i, title }) => [title, `a.xhtml#s${i}`]),
	);
	await measure(
		"parse 3000 chapters in one XHTML file",
		() => {
			const parsed = parseEpubToPayload(bytes);
			if (parsed.sectionBlocks.length !== 3000) throw Error("parse");
		},
		undefined,
		3,
	);
}

// Model a live-query emission after each acknowledgement. The server reply
// is immediate. Measure through the end of the last queued pass.
async function pushHighlights() {
	const queue = new SyncPushQueue();
	const waiting = await db.highlights.where("dirty").equals(1).primaryKeys();
	if (waiting.length !== 150) throw Error("highlight setup");
	let sent = 0;
	await new Promise((resolve, reject) => {
		const schedule = (keys) =>
			queue.schedule(async (heartbeat) => {
				try {
					for (const key of keys) {
						if (!heartbeat()) throw Error("abandoned");
						if (
							await sendHighlight(db, key, async (row) => ({
								...row,
								accepted: true,
								serverTime: 20,
							}))
						) {
							sent++;
							if (sent < waiting.length) schedule(waiting.slice(sent));
							else queue.schedule(async () => resolve());
						}
					}
				} catch (error) {
					reject(error);
				}
			}, "book");
		schedule(waiting);
	});
	if (sent !== 150 || (await db.highlights.where("dirty").equals(1).count()))
		throw Error("highlight push");
}

export async function downloads() {
	const books = Array.from({ length: 150 }, (_, i) => ({
		bookId: `local${i}`,
		title: `Book ${i}`,
		sectionCount: 10,
		parserVersion: "test",
		addedAt: 1,
	}));
	const ids = books.map((row) => row.bookId);
	const sections = ids.flatMap((bookId) =>
		Array.from({ length: 10 }, (_, orderIndex) => ({
			bookId,
			orderIndex,
			title: "Chapter",
			depth: 0,
			blocks: [],
		})),
	);
	await db.books.clear();
	const watching = liveQuery(() => db.books.toArray()).subscribe(() => {});
	try {
		await measure(
			"remove 150 downloads (10 sections each)",
			() => removeDownloads(ids, db),
			async () => {
				await db.books.bulkPut(books);
				await db.sections.bulkPut(sections);
			},
			3,
		);
		if (
			(await db.sections.where("bookId").anyOf(ids).count()) ||
			(await db.books.toArray()).some((b) => b.parserVersion)
		)
			throw Error("downloads");
		const urls = ids.map((bookId) => ({
			bookId,
			version: 5,
			url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
		}));
		await measure(
			"save 150 fetched covers",
			() => saveCovers(books),
			async () => {
				await db.books.bulkPut(books);
				forgetCovers();
				fetchCovers(urls);
				const start = performance.now();
				while (Object.keys(knownCovers([])).length < ids.length) {
					if (performance.now() - start > 5000) throw Error("missing covers");
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
			},
			3,
		);
		if (
			(await db.books.toArray()).some(
				(b) => !b.coverBlob || b.coverVersion !== 5,
			)
		)
			throw Error("save covers");
	} finally {
		watching.unsubscribe();
	}
	const pages = Object.fromEntries(
		books.map(({ bookId }) => [
			bookId,
			`<p>Hello</p><img src="missing/${bookId}.png"/>`,
		]),
	);
	const broken = listedBook(
		pages,
		books.map(({ title, bookId }) => [title, `${bookId}.xhtml`]),
	);
	await measure(
		"parse 150 pages with missing image paths",
		() => {
			if (parseEpubToPayload(broken).sections.length !== 150)
				throw Error("image paths");
		},
		undefined,
		3,
	);
}
