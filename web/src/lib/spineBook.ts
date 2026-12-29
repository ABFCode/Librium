import {
	openBook,
	type Block as SpineBlock,
	type Book as SpineBook,
	type Inline as SpineInline,
	type TocEntry,
} from "@abfcode/spine";
import type { BlockPayload, InlinePayload } from "./blockText";

// The book as Librium stores it: a list of pages, each with its blocks in one
// row. Every saved place, bookmark and highlight is a number in these rows, on
// all devices and on the server, so they have to stay as they are, whatever shape
// spine gives a book.

export type Inline = InlinePayload;
export type Block = BlockPayload & {
	// Only for reading the book's own styles.
	attrs?: { class?: string; style?: string };
};
export type Position = { spineIndex: number; blockIndex: number };
export type ListEntry = { title: string; depth: number; href: string };
export type FoundChapter = ListEntry & { start: Position; end: Position };

export const comparePositions = (a: Position, b: Position) =>
	a.spineIndex - b.spineIndex || a.blockIndex - b.blockIndex;
export const isExternalHref = (href: string) =>
	/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href);

const LOOKS = ["kind", "href", "emph", "strong", "code", "sub", "sup"] as const;
const isAlike = (a: Inline, b: Inline) =>
	LOOKS.every((look) => a[look] === b[look]);

const inlinesOf = (inlines: readonly SpineInline[]): Inline[] => {
	const row: Inline[] = [];
	for (const inline of inlines) {
		const { href, em, strong, code, sub, sup } = inline;
		const look = {
			...(href === undefined ? {} : { href }),
			...(em && { emph: true }),
			...(strong && { strong: true }),
			...(code && { code: true }),
			...(sub && { sub: true }),
			...(sup && { sup: true }),
		};
		if (inline.kind === "image") {
			row.push({ kind: "image", src: inline.src, alt: inline.alt, ...look });
			continue;
		}
		const { text } = inline;
		const next = { kind: href === undefined ? "text" : "link", text, ...look };
		const before = row.at(-1);
		// Words of another language are by themselves in spine. A line break always is.
		if (
			before?.text &&
			text !== "\n" &&
			before.text !== "\n" &&
			isAlike(before, next)
		) {
			before.text += text;
		} else {
			row.push(next);
		}
	}
	return row;
};

type Around = {
	quotes: number;
	list?: { level: number; ordered: boolean; number?: number; isBegun: boolean };
};
type Row = { blocks: Block[]; starts: string[] };

const addTo = (
	row: Row,
	blocks: readonly SpineBlock[],
	around: Around = { quotes: 0 },
): Row => {
	for (const [i, block] of blocks.entries()) {
		if (i > 0 && around.list) {
			// Only what an item begins with has its sign.
			around.list.isBegun = true;
		}
		const add = (shape: Block) => {
			const { ids, className, style } = block;
			row.starts.push(block.start);
			row.blocks.push({
				...shape,
				...(ids?.length ? { anchors: [...ids] } : {}),
				...(className || style ? { attrs: { class: className, style } } : {}),
			});
		};
		switch (block.kind) {
			case "list": {
				const level = (around.list?.level ?? 0) + 1;
				for (const { number, blocks } of block.items) {
					const list = { level, ordered: block.isOrdered, number };
					addTo(row, blocks, {
						quotes: around.quotes,
						// Words between the items of a numbered list are none of them.
						list: { ...list, isBegun: block.isOrdered && number === undefined },
					});
				}
				break;
			}
			case "quote":
				addTo(row, block.blocks, {
					quotes: around.quotes + 1,
					list: around.list && { ...around.list, isBegun: true },
				});
				break;
			case "table":
				add({
					kind: "table",
					inlines: inlinesOf(block.caption?.inlines ?? []),
					table: {
						rows: block.rows.map(({ cells }) => ({
							cells: cells.map(({ blocks, isHeader, colspan, rowspan }) => ({
								inlines: addTo(
									{ blocks: [], starts: [] },
									blocks,
								).blocks.flatMap(({ inlines, figure }, i): Inline[] => [
									...(i > 0 ? [{ kind: "text", text: "\n" }] : []),
									...(figure?.images ?? inlines ?? []),
								]),
								...(isHeader && { header: true }),
								...(colspan && { colspan }),
								...(rowspan && { rowspan }),
							})),
						})),
					},
				});
				break;
			case "figure":
				add({
					kind: "figure",
					figure: {
						images: inlinesOf(block.images),
						caption: inlinesOf(block.caption?.inlines ?? []),
					},
				});
				break;
			case "rule":
				add({ kind: "hr" });
				break;
			case "missing":
				break;
			default: {
				const inlines = inlinesOf(block.inlines);
				const { list, quotes } = around;
				if (block.kind === "heading") {
					add({ kind: "heading", level: block.level, inlines });
				} else if (block.kind === "pre") {
					add({ kind: "pre", inlines });
				} else if (list && !list.isBegun) {
					list.isBegun = true;
					const { level, ordered, number: listIndex } = list;
					add({ kind: "list_item", level, ordered, listIndex, inlines });
				} else if (quotes > 0) {
					add({ kind: "blockquote", level: quotes, inlines });
				} else {
					add({ kind: "paragraph", inlines });
				}
			}
		}
	}
	return row;
};

const flatten = (entries: readonly TocEntry[], depth = 0): ListEntry[] =>
	entries.flatMap(({ label, href, children }) => [
		{ title: label, depth, href },
		...flatten(children, depth + 1),
	]);

const decoded = (text: string) => {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
};
const plain = (title: string) => title.replace(/\s+/g, " ").trim();

/** Whether the list of files is there, with which a zip ends, and a comment. */
const isWhole = (bytes: Uint8Array) => {
	for (
		let i = bytes.length - 22;
		i >= Math.max(0, bytes.length - 65_557);
		i--
	) {
		if (
			bytes[i] === 0x50 &&
			bytes[i + 1] === 0x4b &&
			bytes[i + 2] === 5 &&
			bytes[i + 3] === 6
		) {
			return true;
		}
	}
	return false;
};

export const readBook = (bytes: Uint8Array) => {
	if (!isWhole(bytes)) {
		// Spine reads what is there. As a new book, half of one is worse than none.
		throw new Error("This book is cut off. Download it again.");
	}
	const book: SpineBook = openBook(bytes);
	const { epub } = book;
	const pages = epub.documents.filter((page) => page.isInReadingOrder);
	// The first one, if a page is in the book twice.
	const pageOf = new Map(
		pages.map(({ href }, page) => [href, page] as const).reverse(),
	);
	const rows: Row[] = [];
	const rowOf = (page: number) => {
		rows[page] ??= addTo(
			{ blocks: [], starts: [] },
			page < pages.length ? book.blocks(pages[page]) : [],
		);
		return rows[page];
	};
	const blocks = (page: number) => rowOf(page).blocks;
	const last: Position = { spineIndex: pages.length, blockIndex: 0 };

	/** The block that begins at a place, or the next one. */
	const positionOf = (place: string): Position => {
		const spineIndex = pages.findIndex((page) => place < page.end);
		if (spineIndex < 0) {
			return last;
		}
		const { starts } = rowOf(spineIndex);
		let blockIndex = 0;
		for (let end = starts.length; blockIndex < end; ) {
			const middle = (blockIndex + end) >> 1;
			if (starts[middle] < place) {
				blockIndex = middle + 1;
			} else {
				end = middle;
			}
		}
		return { spineIndex, blockIndex };
	};

	const names: Map<string, number>[] = [];
	const namesOf = (page: number) => {
		if (!names[page]) {
			names[page] = new Map();
			for (const [i, { anchors = [] }] of blocks(page).entries()) {
				for (const name of anchors) {
					if (!names[page].has(name)) {
						names[page].set(name, i);
					}
				}
			}
		}
		return names[page];
	};
	const resolve = (href: string): Position | undefined => {
		const [path] = href.split("#");
		const id = href.slice(path.length + 1);
		const page = pageOf.get(path);
		if (page !== undefined) {
			// Not by spine: a name at the end of a page would lead to the next one, and
			// for one that isn't there it reads the whole page again, each time.
			const at = id
				? (namesOf(page).get(id) ?? namesOf(page).get(decoded(id)))
				: 0;
			return { spineIndex: page, blockIndex: at ?? 0 };
		}
		const target = book.targetOf(href);
		const start = target && positionOf(target.start);
		return start && start.spineIndex < pages.length ? start : undefined;
	};

	const list = flatten(epub.toc);
	let usual: FoundChapter[] | undefined;
	const headingOf = (from: Position, to: Position) =>
		blocksInRange(from, to)
			.filter(({ kind }) => kind === "heading")
			.map(({ inlines = [] }) =>
				plain(inlines.map(({ text, alt = "" }) => text ?? alt).join("")),
			)
			.find(Boolean) ?? "";
	const nameOf = (href: string) =>
		decoded(href.split("#")[0].split("/").pop() ?? "")
			.replace(/\.\w+$/, "")
			.replace(/[-_]+/g, " ")
			.trim();

	/** One for each file. */
	const byFile = (): FoundChapter[] =>
		pages.map(({ href }, spineIndex) => {
			const start = { spineIndex, blockIndex: 0 };
			const end = { spineIndex: spineIndex + 1, blockIndex: 0 };
			return { title: headingOf(start, end), depth: 0, href, start, end };
		});

	/**
	 * Those of the contents list, or what spine finds if that is of no use.
	 * withPictures: headings that are only a picture begin one, too.
	 */
	const findChapters = (withPictures: boolean): FoundChapter[] => {
		const listed = list.flatMap((entry) => {
			const start = entry.href ? resolve(entry.href) : undefined;
			return start ? [{ ...entry, start }] : [];
		});
		const keyOf = ({ start }: { start: Position }) =>
			`${start.spineIndex}:${start.blockIndex}`;
		const found = book.chapters.flatMap(({ title, depth, own }) => {
			const start = positionOf(own.start);
			const page = pages[start.spineIndex];
			// Notes and the like that the book puts aside are not in its list.
			return page && (title || page.isLinear)
				? [{ title, depth, href: page.href, start }]
				: [];
		});
		const titled = found.filter(({ title }) => title);
		const titles = new Set(list.map(({ title }) => plain(title)));
		const isByFile =
			found.length === pages.length &&
			found.every(({ start }, i) => keyOf({ start }) === `${i}:0`) &&
			// Without a name only up to the first chapter: that is what comes before it.
			!(
				found[0].title === "" &&
				found.slice(found.indexOf(titled[0])).length === titled.length
			);
		// Then spine went by what the pages say.
		const isFound =
			titled.some(({ title }) => !titles.has(plain(title))) ||
			new Set(titled.map(keyOf)).size > new Set(listed.map(keyOf)).size;
		if (isByFile ? isFound || listed.length === 0 : titled.length === 0) {
			return byFile().map((page, i) => ({
				...page,
				title: found[i]?.title || page.title || nameOf(page.href),
			}));
		}
		const isPicture = ({ start }: { start: Position }) => {
			const block = blocks(start.spineIndex)[start.blockIndex];
			return (
				block?.kind === "heading" &&
				block.inlines?.some(({ kind }) => kind === "image")
			);
		};
		const pictures = withPictures
			? found.filter((chapter) => !chapter.title && isPicture(chapter))
			: [];
		const all = [...(isFound ? titled : listed), ...pictures];
		// Of several at one place the highest, and of those the first.
		const cuts = new Map<string, (typeof all)[number]>();
		for (const cut of all) {
			const key = keyOf(cut);
			if ((cuts.get(key)?.depth ?? Number.POSITIVE_INFINITY) > cut.depth) {
				cuts.set(key, cut);
			}
		}
		const starts = [...cuts.values()].sort((a, b) =>
			comparePositions(a.start, b.start),
		);
		const beginning = { spineIndex: 0, blockIndex: 0 };
		if (comparePositions(starts[0].start, beginning) !== 0) {
			const [{ href }] = pages;
			starts.unshift({ title: "", depth: 0, href, start: beginning });
		}
		return starts.map((cut, i) => {
			const end = starts[i + 1]?.start ?? last;
			const title = cut.title || headingOf(cut.start, end) || nameOf(cut.href);
			return { ...cut, title, end };
		});
	};

	const blocksInRange = (from: Position, to: Position): Block[] =>
		pages.slice(from.spineIndex, to.spineIndex + 1).flatMap((_, i) => {
			const page = from.spineIndex + i;
			return blocks(page).slice(
				i === 0 ? from.blockIndex : 0,
				page === to.spineIndex ? to.blockIndex : undefined,
			);
		});

	return {
		metadata: book.metadata,
		pageCount: pages.length,
		hrefOf: (page: number) => pages[page].href,
		list,
		blocks,
		blocksInRange,
		resolve,
		chapters: (withPictures = false) => {
			if (withPictures) {
				return findChapters(true);
			}
			usual ??= findChapters(false);
			return usual;
		},
		byFile,
		cover: () => book.cover(),
		file: (href: string) => {
			const file = book.file(href);
			// Spine keeps the packed bytes for as long as someone has those it gave.
			return file && { ...file, bytes: file.bytes.slice() };
		},
		fileNames: () => epub.files.map(({ href }) => href),
		source: (href: string) => epub.source(href),
	};
};
export type StoredBook = ReturnType<typeof readBook>;
