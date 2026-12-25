// Turns an EPUB, as read by @abfcode/spine, into what Librium stores: the
// chapters with their blocks, the pictures, the cover and the details.

import type { Block, Book, Inline, Position, TocItem } from "@abfcode/spine";
import { comparePositions, isSpineError, parse } from "@abfcode/spine";

export interface SectionPayload {
	title: string;
	orderIndex: number;
	depth: number;
	href?: string;
	anchor?: string;
}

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
}

const BEGINNING: Position = { spineIndex: 0, blockIndex: 0 };

// spine ≥0.6 resolves internal srcs to archive-relative paths (directly
// usable with openResource) and passes external URLs through untouched —
// so the only job left here is telling the two apart.
function isExternalSrc(src: string): boolean {
	const lower = src.trim().toLowerCase();
	return (
		lower.startsWith("http://") ||
		lower.startsWith("https://") ||
		lower.startsWith("data:") ||
		lower.startsWith("//")
	);
}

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
	// A title page the list leaves out belongs to the first chapter.
	const first = sections.find(
		(s) => s.start && comparePositions(s.start, starts[0]) === 0,
	);
	if (first && hasText(book.blocksInRange(BEGINNING, starts[0]))) {
		first.start = BEGINNING;
	}
	return sections;
}

const hasText = (blocks: Block[]) =>
	blocks.some(
		(block) =>
			block.table ||
			[...(block.inlines ?? []), ...(block.figure?.caption ?? [])].some(
				(inline) => inline.kind !== "image" && inline.text?.trim(),
			),
	);

// The library shows the cover. A chapter with nothing else in it is in the way.
const withoutBareCover = (book: Book, chapters: Section[]) =>
	chapters.length > 1 &&
	!hasText(book.blocksInRange(BEGINNING, chapters[0].end as Position))
		? chapters.slice(1)
		: chapters;

function convertInlines(
	inlines: Inline[],
	book: Book,
	images: Map<string, ImagePayload>,
): Inline[] {
	return inlines.map((inline) => {
		if (inline.kind !== "image") return inline;
		const src = inline.src ?? "";
		if (!src || isExternalSrc(src)) return inline;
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
	const out: Block = { ...block };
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

function ensureImage(
	book: Book,
	href: string,
	images: Map<string, ImagePayload>,
): void {
	if (!href || images.has(href)) return;
	const bytes = book.openResource(href);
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
		return parse(bytes);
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
	sections.forEach(({ start, end }, sectionOrderIndex) => {
		if (!start || !end) return;
		const blocks = book
			.blocksInRange(start, end)
			.map((block) => convertBlock(block, book, images));
		if (blocks.length > 0) sectionBlocks.push({ sectionOrderIndex, blocks });
	});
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
				title: title.trim() || `Section ${orderIndex + 1}`,
				orderIndex,
				depth,
				href: path || undefined,
				anchor: anchor || undefined,
			};
		}),
		sectionBlocks,
		images: [...images.values()],
		cover: cover && { contentType: cover.mediaType, bytes: cover.bytes },
	};
}
