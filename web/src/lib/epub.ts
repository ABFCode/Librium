// Turns an EPUB, as read by @abfcode/spine, into what Librium stores: the
// chapters with their blocks, the pictures, the cover and the details.

import { isSpineError } from "@abfcode/spine";
import { bookLayout } from "./bookStyles";
import { sha256Hex } from "./contentHash";
import { INCOMPLETE_BOOK_MESSAGE, NO_READABLE_TEXT_MESSAGE } from "./noText";
import { inParagraphs, withoutMarkup } from "./paragraphs";
import { findParts, type Part } from "./parts";
import {
	type Block,
	comparePositions,
	type Inline,
	isExternalHref,
	type Position,
	readBook,
	type StoredBook,
} from "./spineBook";

export interface SectionPayload {
	title: string;
	orderIndex: number;
	depth: number;
	href?: string;
	anchor?: string;
	// How many of its blocks come before it in the book: a title page, pictures.
	front?: number;
	// Nothing in it, or its text is in another chapter, at the same place.
	isEmpty?: boolean;
	sameAs?: number;
	// The chapters within it, when it is far too long for one.
	parts?: Part[];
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
	// The entry that has the text of this one.
	sameAs?: number;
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

/**
 * The chapters of a book, which together hold all of its text.
 *
 * They are the entries of its contents list, one for one, because saved places
 * count them. Many books have a list that is of no use, with a single entry
 * such as "Start". Theirs are found by spine, and it finds more with each version.
 * known is how many the book had when its places were first saved: they stay as
 * they were then, and what is found now are chapters within them.
 */
function buildSections(book: StoredBook, known?: number): Section[] {
	const listed: Section[] = book.list.map((entry) => ({
		...entry,
		start: entry.href ? book.resolve(entry.href) : undefined,
	}));
	const found = book.chapters();
	const hrefs = new Set(listed.map((entry) => entry.href));
	const named = found.filter((chapter) => hrefs.has(chapter.href));
	const usual =
		found.length === 1 && book.pageCount > 2
			? // Nothing in it names a chapter. Its files are at least of a size to read.
				withoutBareCover(book, book.byFile())
			: named.length < found.length / 2
				? withoutBareCover(book, found)
				: byList(book, listed);
	if (!known || usual.length === known) {
		return usual;
	}
	// The other ways, one of which it went before. A drawn cover once had words.
	const files = book.byFile();
	const headings = byHeadings(book);
	const others = [
		...(book.list.length <= headings.length ? [headings] : []),
		withoutBareCover(book, book.chapters(true)),
		withoutBareCover(book, files),
		files,
		found,
	];
	return (
		others.find((sections) => sections.length === known) ??
		(listed.length === known ? byList(book, listed) : usual)
	);
}

/** Each heading, as for books without a list. A picture counts as well. */
const byHeadings = (book: StoredBook): Section[] => {
	const listed: Section[] = [];
	const above: number[] = [];
	for (let page = 0; page < book.pageCount; page++) {
		for (const { kind, level = 1, inlines = [], anchors } of book.blocks(
			page,
		)) {
			if (kind !== "heading") {
				continue;
			}
			while (above.length > 0 && above[above.length - 1] >= level) {
				above.pop();
			}
			// As it was: of several at one place, the last with a name has the text.
			const title =
				inlines.map(({ text, alt }) => text ?? (alt || "[image]")).join("") ||
				"Untitled";
			const href = `${book.hrefOf(page)}${anchors ? `#${anchors[0]}` : ""}`;
			const start = book.resolve(href);
			listed.push({ title, depth: above.length, href, start });
			above.push(level);
		}
	}
	return byList(book, listed);
};

function byList(book: StoredBook, listed: Section[]): Section[] {
	const sections = listed.map((entry) => ({ ...entry }));
	// Compute the next distinct start in reading order, while keeping
	// the book's own list order and its duplicate entries intact.
	const ordered = sections
		.flatMap((section) =>
			section.start ? [{ section, start: section.start }] : [],
		)
		.sort((a, b) => comparePositions(a.start, b.start));
	let end: Position = { spineIndex: book.pageCount, blockIndex: 0 };
	for (let i = ordered.length - 1; i >= 0; i--) {
		const { start, section } = ordered[i];
		if (
			i + 1 < ordered.length &&
			comparePositions(start, ordered[i + 1].start) !== 0
		) {
			end = ordered[i + 1].start;
		}
		section.end = end;
	}
	// Several entries for one place, such as "Part One" and its first chapter, have
	// one text between them, and nobody reads it twice. It belongs to the last of
	// those that stand together, if it has a name. Any further on, such as "Start
	// reading" at the end of the list, only lead there.
	const owners = new Map<string, { index: number; last: number }>();
	const placeOf = ({ start }: Section) =>
		start && `${start.spineIndex}:${start.blockIndex}`;
	for (const [index, section] of sections.entries()) {
		const place = placeOf(section);
		if (!place) {
			continue;
		}
		const owner = owners.get(place);
		if (!owner) {
			owners.set(place, { index, last: index });
		} else if (owner.last === index - 1) {
			owner.last = index;
			if (section.title.trim()) {
				owner.index = index;
			}
		}
	}
	for (const [index, section] of sections.entries()) {
		const owner = owners.get(placeOf(section) ?? "")?.index;
		if (owner !== undefined && owner !== index) {
			section.sameAs = owner;
			section.start = undefined;
		}
	}
	// What the list leaves out before the first chapter belongs to that one.
	const first = sections.find(
		(s) => s.start && comparePositions(s.start, ordered[0].start) === 0,
	);
	if (
		first &&
		hasContent(book, book.blocksInRange(BEGINNING, ordered[0].start))
	) {
		first.front = BEGINNING;
	}
	return sections;
}

const inlinesOf = (block: Block) => [
	...(block.inlines ?? []),
	...(block.figure?.images ?? []),
	...(block.figure?.caption ?? []),
];

/** Mostly a link within the book, or the heading above a list of them. */
const isEntry = (block: Block) => {
	let all = 0;
	let linked = 0;
	for (const { kind, text = "", href = "" } of inlinesOf(block)) {
		if (kind === "image") {
			return false;
		}
		const length = text.trim().length;
		all += length;
		linked += kind === "link" && !isExternalHref(href) ? length : 0;
	}
	return (
		linked > all * 0.6 ||
		/^(table of )?contents$/i.test(
			block.inlines
				?.map(({ text }) => text)
				.join("")
				.trim() ?? "",
		)
	);
};
/** A page that repeats the list of chapters, which the reader has already. */
const isContents = (blocks: Block[]) => blocks.filter(isEntry).length >= 5;

const hasWords = (blocks: Block[]) =>
	blocks.some(
		(block) =>
			block.table || inlinesOf(block).some((inline) => inline.text?.trim()),
	);
/** Words or a picture. The library shows the cover, so that doesn't count. */
const hasContent = (book: StoredBook, blocks: Block[]) => {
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
const withoutBareCover = (book: StoredBook, chapters: Section[]) => {
	const [first, ...others] = chapters;
	const blocks = book.blocksInRange(BEGINNING, first.end as Position);
	return others.length === 0 || hasWords(blocks)
		? chapters
		: others.map((chapter, i) => ({
				...chapter,
				front: i === 0 && hasContent(book, blocks) ? BEGINNING : undefined,
			}));
};

type Pictures = {
	images: Map<string, ImagePayload>;
	// Looked for in vain, once.
	missing: Set<string>;
	byName?: Map<string, string | undefined>;
};

function convertInlines(
	inlines: Inline[],
	book: StoredBook,
	pictures: Pictures,
): Inline[] {
	return inlines.map((inline) => {
		if (inline.kind !== "image") return inline;
		const src = inline.src ?? "";
		if (!src || isExternalHref(src)) return inline;
		ensureImage(book, src, pictures);
		const meta = pictures.images.get(src);
		return {
			...inline,
			width: meta?.width,
			height: meta?.height,
		};
	});
}

function convertBlock(
	block: Block,
	book: StoredBook,
	pictures: Pictures,
): Block {
	const { attrs: _, ...out } = block;
	if (block.inlines)
		out.inlines = convertInlines(block.inlines, book, pictures);
	if (block.table) {
		out.table = {
			rows: block.table.rows.map((r) => ({
				cells: r.cells.map((c) => ({
					...c,
					inlines: convertInlines(c.inlines, book, pictures),
				})),
			})),
		};
	}
	if (block.figure) {
		out.figure = {
			images: convertInlines(block.figure.images, book, pictures),
			caption: convertInlines(block.figure.caption, book, pictures),
		};
	}
	return out;
}

/** For a path that leads nowhere, when only one file in the book has the name. */
const openByName = (book: StoredBook, href: string, pictures: Pictures) => {
	const nameOf = (path: string) =>
		path.slice(path.lastIndexOf("/") + 1).toLowerCase();
	if (!pictures.byName) {
		const byName = new Map<string, string | undefined>();
		for (const entry of book.fileNames()) {
			const name = nameOf(entry);
			byName.set(name, byName.has(name) ? undefined : entry);
		}
		pictures.byName = byName;
	}
	const found = pictures.byName.get(nameOf(href));
	return found ? book.file(found) : undefined;
};

function ensureImage(book: StoredBook, href: string, pictures: Pictures): void {
	const { images, missing } = pictures;
	if (!href || images.has(href) || missing.has(href)) return;
	const { bytes, mediaType } =
		book.file(href) ?? openByName(book, href, pictures) ?? {};
	if (!bytes?.length) {
		missing.add(href);
		return;
	}
	// width/height are not populated — the reader re-anchors after images load
	// instead.
	images.set(href, { href, bytes, contentType: mediaType });
}

// Shown wherever a parse error surfaces: the import queue, a re-download and
// the reader. spine's own wording ("no spine content found") means nothing
// to a reader.
export { NO_READABLE_TEXT_MESSAGE };

// spine throws for a file with nothing readable in it. Translate that one case; every other error keeps
// spine's message.
function parseBook(bytes: Uint8Array): StoredBook {
	try {
		return readBook(bytes);
	} catch (err) {
		if (isSpineError(err, "no_text")) {
			throw new Error(NO_READABLE_TEXT_MESSAGE);
		}
		throw err;
	}
}

const LETTERS = /[^\p{L}\p{N}]/gu;
/** Whether the text there begins with that name, or a line that is part of it. */
const isNamed = (blocks: Block[], from: number, name: string) => {
	const wanted = name.toLowerCase().replace(LETTERS, "");
	return blocks
		.slice(from, from + 4)
		.map((block) => textOf(block).toLowerCase().replace(LETTERS, ""))
		.some((line) => line && (line.startsWith(wanted) || wanted.includes(line)));
};
const FIGURE = /^(fig|figure|map|table|plate|photo|illustration|image)s?\b/i;

/** What a contents page within the text links to, by section. */
const byLinks = (sections: SectionBlocksPayload[]) => {
	const found = new Map<number, Part[]>();
	for (const { blocks } of sections) {
		for (const block of blocks) {
			if (!isEntry(block)) {
				continue;
			}
			const links = (block.inlines ?? []).filter(
				(inline) => inline.to && inline.text?.trim(),
			);
			for (const { to, text = "" } of links) {
				const [section, from] = to ?? [0, 0];
				const parts = found.get(section) ?? [];
				const whole = links.length === 1 ? textOf(block) : text;
				// In order. A link back to the list, or to a note, is not one of them.
				if (from > (parts.at(-1)?.from ?? -1) && !FIGURE.test(whole.trim())) {
					parts.push({ title: shortened(whole), from });
				}
				found.set(section, parts);
			}
		}
	}
	// An index leads to places without a name.
	for (const { sectionOrderIndex: section, blocks } of sections) {
		const parts = found.get(section) ?? [];
		const named = parts.filter(({ from, title }) =>
			isNamed(blocks, from, title),
		);
		if (named.length < parts.length * 0.6) {
			found.delete(section);
		}
	}
	return found;
};

/** What spine finds, where the list has one entry for several of them. */
const bySpine = (
	book: StoredBook,
	sections: Section[],
	placeOf: (at: Position) => [number, number] | undefined,
) => {
	const found = new Map<number, Part[]>();
	for (const { start, title } of sections.length > 0 ? book.chapters() : []) {
		const [section, from] = placeOf(start) ?? [];
		if (section !== undefined && from !== undefined) {
			const parts = found.get(section) ?? [];
			parts.push({ title: shortened(title), from });
			found.set(section, parts);
		}
	}
	return found;
};
const textOf = (block: Block) =>
	(block.inlines ?? []).map(({ text }) => text ?? "").join("");

/** Parse EPUB bytes into the Librium ingest payload. known: see buildSections. */
export function parseEpubToPayload(
	bytes: Uint8Array,
	known?: number,
): EpubPayload {
	return buildPayload(parseBook(bytes), known);
}

export type EpubInput = {
	bytes: Uint8Array;
	known?: number;
	backupHash?: string;
};

// Older imports could already be missing pages. Only accept such a backup
// when it matches the original upload, never a damaged download.
export async function parseEpubForDevice({
	bytes,
	known,
	backupHash,
}: EpubInput) {
	const book = parseBook(bytes);
	const verified =
		!book.isComplete && !!backupHash && (await sha256Hex(bytes)) === backupHash;
	return buildPayload(book, known, verified);
}

function buildPayload(
	book: StoredBook,
	known?: number,
	verified = false,
): EpubPayload {
	if (!book.isComplete && !verified) {
		throw new Error(INCOMPLETE_BOOK_MESSAGE);
	}
	const sections = buildSections(book, known);
	const pictures: Pictures = { images: new Map(), missing: new Set() };
	const sectionBlocks: SectionBlocksPayload[] = [];
	const fronts: number[] = [];
	// Where each block of the book went, for the links to it.
	// By page and block, since there can be half a million of them.
	// Many sections can share one XHTML file. Index both coordinates
	// directly instead of keeping a sparse block array for each section.
	const places: { sections: number[]; blocks: number[] }[] = [];
	const placeOf = ({
		spineIndex,
		blockIndex,
	}: Position): [number, number] | undefined => {
		const page = places[spineIndex];
		if (page?.sections[blockIndex] !== undefined) {
			return [page.sections[blockIndex], page.blocks[blockIndex]];
		}
	};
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
			places[page] ??= { sections: [], blocks: [] };
			const went = places[page];
			const hasList = isFront && isContents(blocks.slice(first, end));
			if (blocks.length === 0 && !isLast) {
				// A link to it leads to what comes after it.
				went.sections[0] ??= section;
				went.blocks[0] ??= into.length;
			}
			for (let i = first; i < end; i++) {
				went.sections[i] ??= section;
				went.blocks[i] ??= into.length;
				if (hasList && isEntry(blocks[i])) {
					continue;
				}
				const block = convertBlock(blocks[i], book, pictures);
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
	const led = (inlines: Inline[]) => {
		if (!inlines.some((inline) => inline.kind === "link")) return inlines;
		return inlines.map((inline): Inline => {
			if (inline.kind !== "link" || !inline.href) return inline;
			const at = isExternalHref(inline.href)
				? undefined
				: book.resolve(inline.href);
			const to = at && placeOf(at);
			return to ? { ...inline, to } : inline;
		});
	};
	for (const { blocks } of sectionBlocks) {
		for (const block of blocks) {
			if (block.inlines) block.inlines = led(block.inlines);
			if (block.figure) block.figure.caption = led(block.figure.caption);
			for (const row of block.table?.rows ?? []) {
				for (const cell of row.cells) cell.inlines = led(cell.inlines);
			}
		}
	}
	const told = [byLinks(sectionBlocks), bySpine(book, sections, placeOf)];
	const parts = new Map(
		sectionBlocks.map(({ sectionOrderIndex: index, blocks }) => [
			index,
			findParts(
				blocks,
				told.map((found) => found.get(index) ?? []),
			),
		]),
	);
	const filled = new Set(sectionBlocks.map((s) => s.sectionOrderIndex));
	const cover = book.cover();
	const meta = book.metadata;
	return {
		metadata: {
			title: meta.title,
			authors: meta.authors.map(({ name }) => name),
			language: meta.language || undefined,
			publisher: meta.publisher || undefined,
			publishedAt: meta.published || undefined,
			series: meta.series?.name || undefined,
			seriesIndex: meta.series?.position || undefined,
			subjects: [...meta.subjects],
			// The server still asks for an id and a type, which spine doesn't have.
			identifiers: meta.identifiers.map(({ scheme = "", value }) => ({
				id: "",
				scheme,
				value,
				type: "",
			})),
		},
		sections: sections.map(({ title, depth, href, sameAs }, orderIndex) => {
			const [path, anchor] = href.split("#");
			return {
				title: shortened(title) || `Section ${orderIndex + 1}`,
				orderIndex,
				depth,
				href: path || undefined,
				anchor: anchor || undefined,
				front: fronts[orderIndex] || undefined,
				isEmpty: !filled.has(orderIndex) || undefined,
				sameAs,
				parts: parts.get(orderIndex)?.length
					? parts.get(orderIndex)
					: undefined,
			};
		}),
		sectionBlocks,
		images: [...pictures.images.values()],
		cover: cover && { contentType: cover.mediaType, bytes: cover.bytes },
	};
}
