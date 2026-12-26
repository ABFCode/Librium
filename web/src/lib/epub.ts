// Turns an EPUB, as read by @abfcode/spine, into what Librium stores: the
// chapters with their blocks, the pictures, the cover and the details.

import type { Block, Book, Inline, Position, TocItem } from "@abfcode/spine";
import {
	comparePositions,
	isExternalHref,
	isSpineError,
	parse,
} from "@abfcode/spine";
import { bookLayout } from "./bookStyles";
import { inParagraphs, withoutMarkup } from "./paragraphs";

export interface SectionPayload {
	title: string;
	orderIndex: number;
	depth: number;
	href?: string;
	anchor?: string;
	// How many of its blocks come before it in the book: a title page, pictures.
	front?: number;
	// Its text is in another chapter, which begins at the same place.
	isEmpty?: boolean;
}

/** A link within the book knows the chapter and the block it leads to. */
type StoredInline = Inline & { to?: [section: number, block: number] };

export interface SectionBlocksPayload {
	sectionOrderIndex: number;
	blocks: Block[];
}

export interface ImagePayload {
	href: string;
	contentType?: string;
	bytes: Uint8Array<ArrayBuffer>;
	width?: number;
	height?: number;
}

export interface EpubPayload {
	metadata: {
		title: string;
		authors: string[];
		language?: string;
		publisher?: string;
		publishedAt?: string;
		series?: string;
		seriesIndex?: string;
		subjects: string[];
		identifiers: { id: string; scheme: string; value: string; type: string }[];
	};
	sections: SectionPayload[];
	sectionBlocks: SectionBlocksPayload[];
	images: ImagePayload[];
	cover?: { contentType: string; bytes: Uint8Array<ArrayBuffer> };
}

interface Section {
	title: string;
	depth: number;
	href: string;
	// Neither, if the list names a page the book does not have.
	start?: Position;
	// The first block after it.
	end?: Position;
	// Where the pages before the first chapter begin, if there is anything on them.
	front?: Position;
}

const LONGEST_FRONT = 80;
const BEGINNING: Position = { spineIndex: 0, blockIndex: 0 };

/** Some lists have the first paragraph of a chapter for its name, or all of it. */
const LONGEST_TITLE = 160;
const shortened = (title: string) => {
	const clean = withoutMarkup(title).replace(/\s+/g, " ").trim();
	return clean.length > LONGEST_TITLE
		? `${clean.slice(0, 90).replace(/\s+\S*$/, "")}…`
		: clean;
};

const flatten = (
	items: TocItem[],
	depth = 0,
): { title: string; depth: number; href: string }[] =>
	items.flatMap((item) => [
		{ title: item.label, depth, href: item.href },
		...flatten(item.children, depth + 1),
	]);

/**
 * The chapters of a book, which together hold all of its text.
 *
 * They are the entries of its contents list, one for one, because saved places
 * count them. Many books have a list that is of no use, with a single entry
 * such as "Start". Theirs are found by spine.
 */
function buildSections(book: Book): Section[] {
	const listed: Section[] = flatten(book.toc).map((entry) => {
		const at = entry.href ? book.resolveAnchor(entry.href) : undefined;
		return {
			...entry,
			start: at && { spineIndex: at.spineIndex, blockIndex: at.blockIndex },
		};
	});
	const chapters = book.chapters();
	if (chapters.length === 1 && book.spine.length > 2) {
		// Nothing in it names a chapter. Its files are at least of a size to read.
		return withoutBareCover(
			book,
			book.chapters({ granularity: "spine", titleSource: "heading" }),
		);
	}
	const hrefs = new Set(listed.map((entry) => entry.href));
	const named = chapters.filter((chapter) => hrefs.has(chapter.href));
	if (named.length < chapters.length / 2) {
		return withoutBareCover(book, chapters);
	}

	const starts = listed
		.flatMap((entry) => entry.start ?? [])
		.sort(comparePositions);
	const last: Position = { spineIndex: book.spine.length, blockIndex: 0 };
	const sections = listed.map((entry) => {
		const { start } = entry;
		return {
			...entry,
			end:
				start && (starts.find((s) => comparePositions(s, start) > 0) ?? last),
		};
	});
	// Two entries for one place, such as "Part One" and its first chapter. The text
	// belongs to the last of them that has a name, and nobody reads it twice.
	const owners = new Map<string, Section>();
	for (const section of sections) {
		if (section.start) {
			const { spineIndex, blockIndex } = section.start;
			const place = `${spineIndex}:${blockIndex}`;
			if (section.title.trim() || !owners.has(place)) {
				owners.set(place, section);
			}
		}
	}
	const withText = new Set(owners.values());
	for (const section of sections) {
		if (!withText.has(section)) {
			section.start = undefined;
		}
	}
	// What the list leaves out before the first chapter belongs to that one.
	const first = sections.find(
		(s) => s.start && comparePositions(s.start, starts[0]) === 0,
	);
	if (first && hasContent(book, book.blocksInRange(BEGINNING, starts[0]))) {
		first.front = BEGINNING;
	}
	return sections;
}

const inlinesOf = (block: Block) => [
	...(block.inlines ?? []),
	...(block.figure?.images ?? []),
	...(block.figure?.caption ?? []),
];

/** A page that only repeats the list of chapters, which the reader has already. */
const isContents = (blocks: Block[]) => {
	const count = (inlines: Inline[]) =>
		inlines.reduce((sum, inline) => sum + (inline.text?.trim().length ?? 0), 0);
	const inlines = blocks.flatMap(inlinesOf);
	const links = inlines.filter(
		({ kind, href = "" }) => kind === "link" && !isExternalHref(href),
	);
	return links.length > 4 && count(links) > count(inlines) * 0.6;
};

const hasWords = (blocks: Block[]) =>
	blocks.some(
		(block) =>
			block.table || inlinesOf(block).some((inline) => inline.text?.trim()),
	);
/** Words or a picture. The library shows the cover, so that doesn't count. */
const hasContent = (book: Book, blocks: Block[]) => {
	const pictures = blocks
		.flatMap(inlinesOf)
		.flatMap(({ kind, src }) => (kind === "image" && src ? [src] : []));
	const isAllCover = () => {
		const cover = book.cover()?.href;
		return pictures.every((src) => src === cover);
	};
	return hasWords(blocks) || (pictures.length > 0 && !isAllCover());
};

// A chapter with no words, such as the cover, is no chapter.
const withoutBareCover = (book: Book, chapters: Section[]) => {
	const [first, ...others] = chapters;
	const blocks = book.blocksInRange(BEGINNING, first.end as Position);
	return others.length === 0 || hasWords(blocks)
		? chapters
		: others.map((chapter, i) => ({
				...chapter,
				front: i === 0 && hasContent(book, blocks) ? BEGINNING : undefined,
			}));
};

function convertInlines(
	inlines: Inline[],
	book: Book,
	images: Map<string, ImagePayload>,
): Inline[] {
	return inlines.map((inline) => {
		if (inline.kind !== "image") return inline;
		const src = inline.src ?? "";
		if (!src || isExternalHref(src)) return inline;
		ensureImage(book, src, images);
		const meta = images.get(src);
		return {
			...inline,
			width: meta?.width,
			height: meta?.height,
		};
	});
}

function convertBlock(
	block: Block,
	book: Book,
	images: Map<string, ImagePayload>,
): Block {
	const { attrs: _, ...out } = block;
	if (block.inlines) out.inlines = convertInlines(block.inlines, book, images);
	if (block.table) {
		out.table = {
			rows: block.table.rows.map((r) => ({
				cells: r.cells.map((c) => ({
					...c,
					inlines: convertInlines(c.inlines, book, images),
				})),
			})),
		};
	}
	if (block.figure) {
		out.figure = {
			images: convertInlines(block.figure.images, book, images),
			caption: convertInlines(block.figure.caption, book, images),
		};
	}
	return out;
}

/** For a path that leads nowhere, when only one file in the book has the name. */
const openByName = (book: Book, href: string) => {
	const nameOf = (path: string) => path.split("/").pop()?.toLowerCase();
	const [found, ...others] = book
		.entryNames()
		.filter((entry) => nameOf(entry) === nameOf(href));
	return found && others.length === 0 ? book.openResource(found) : undefined;
};

function ensureImage(
	book: Book,
	href: string,
	images: Map<string, ImagePayload>,
): void {
	if (!href || images.has(href)) return;
	const bytes = book.openResource(href) ?? openByName(book, href);
	if (!bytes || bytes.length === 0) return;
	// contentType is inferred at save time (localBook.ts); width/height are
	// not populated — the reader re-anchors after images load instead.
	images.set(href, { href, bytes });
}

// Shown wherever a parse error surfaces: the import queue, a re-download and
// the reader. spine's own wording ("no spine content found") means nothing
// to a reader.
export const NO_READABLE_TEXT_MESSAGE =
	"No readable text was found in this file.";

// spine throws for a file with nothing readable in it. Translate that one case; every other error keeps
// spine's message.
function parseBook(bytes: Uint8Array): Book {
	try {
		return parse(bytes, { blockAttributes: true });
	} catch (err) {
		if (isSpineError(err, "no_spine")) {
			throw new Error(NO_READABLE_TEXT_MESSAGE);
		}
		throw err;
	}
}

/** Parse EPUB bytes into the Librium ingest payload. */
export function parseEpubToPayload(bytes: Uint8Array): EpubPayload {
	const book = parseBook(bytes);
	const sections = buildSections(book);
	const images = new Map<string, ImagePayload>();
	const sectionBlocks: SectionBlocksPayload[] = [];
	const fronts: number[] = [];
	// Where each block of the book went, for the links to it.
	const places = new Map<string, [section: number, block: number]>();
	const layoutOf = bookLayout(book);
	const take = (
		section: number,
		from: Position,
		to: Position,
		into: Block[],
		isFront = false,
	) => {
		for (let page = from.spineIndex; page <= to.spineIndex; page++) {
			const blocks = book.blocks(page);
			const first = page === from.spineIndex ? from.blockIndex : 0;
			const isLast = page === to.spineIndex;
			const end = isLast ? to.blockIndex : blocks.length;
			const isLeftOut = isFront && isContents(blocks.slice(first, end));
			if ((blocks.length === 0 && !isLast) || isLeftOut) {
				// A link to it leads to what comes after it.
				places.set(`${page}:0`, [section, into.length]);
			}
			if (isLeftOut) {
				continue;
			}
			for (let i = first; i < end; i++) {
				places.set(`${page}:${i}`, [section, into.length]);
				const block = convertBlock(blocks[i], book, images);
				into.push(
					...inParagraphs({ ...block, ...layoutOf(blocks[i], blocks[i - 1]) }),
				);
			}
		}
	};
	sections.forEach(({ front, start, end }, section) => {
		if (!start || !end) return;
		const blocks: Block[] = [];
		if (front) {
			take(section, front, start, blocks, true);
			// Longer, and it is a chapter that the list forgot.
			fronts[section] = blocks.length <= LONGEST_FRONT ? blocks.length : 0;
		}
		take(section, start, end, blocks);
		if (blocks.length > 0) {
			sectionBlocks.push({ sectionOrderIndex: section, blocks });
		}
	});
	const led = (inlines: Inline[]) =>
		inlines.map((inline): StoredInline => {
			if (inline.kind !== "link" || !inline.href) return inline;
			const at = isExternalHref(inline.href)
				? undefined
				: book.resolveAnchor(inline.href);
			const to = at && places.get(`${at.spineIndex}:${at.blockIndex}`);
			return to ? { ...inline, to } : inline;
		});
	for (const { blocks } of sectionBlocks) {
		for (const block of blocks) {
			if (block.inlines) block.inlines = led(block.inlines);
			if (block.figure) block.figure.caption = led(block.figure.caption);
			for (const row of block.table?.rows ?? []) {
				for (const cell of row.cells) cell.inlines = led(cell.inlines);
			}
		}
	}
	const filled = new Set(sectionBlocks.map((s) => s.sectionOrderIndex));
	const cover = book.cover();
	const meta = book.metadata;
	return {
		metadata: {
			title: meta.title,
			authors: meta.authors,
			language: meta.language || undefined,
			publisher: meta.publisher || undefined,
			publishedAt: meta.date || undefined,
			series: meta.series?.name || undefined,
			seriesIndex: meta.series?.index || undefined,
			subjects: meta.subjects.map((s) => s.value).filter(Boolean),
			// The server still asks for a type, which spine now gives as scheme.
			identifiers: meta.identifiers.map(({ id, scheme, value }) => ({
				id,
				scheme,
				value,
				type: "",
			})),
		},
		sections: sections.map(({ title, depth, href }, orderIndex) => {
			const [path, anchor] = href.split("#");
			return {
				title: shortened(title) || `Section ${orderIndex + 1}`,
				orderIndex,
				depth,
				href: path || undefined,
				anchor: anchor || undefined,
				front: fronts[orderIndex] || undefined,
				isEmpty: !filled.has(orderIndex) || undefined,
			};
		}),
		sectionBlocks,
		images: [...images.values()],
		cover: cover && { contentType: cover.mediaType, bytes: cover.bytes },
	};
}
