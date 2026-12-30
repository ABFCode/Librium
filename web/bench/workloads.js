import { db, removeLocalContent, saveImportedBook } from "../src/lib/db";
import {
	addCollectionBooks,
	mergeShelf,
	mergeStatuses,
} from "../src/lib/librarySync";
import { findAnchor } from "../src/lib/readerAnchors";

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
