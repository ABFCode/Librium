import { type BlockPayload, inlinesToText } from "./blockText";
import { type ChapterName, chapterName, isOnlyLabel } from "./chapterName";

const plain = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
const holds = (text: string, part: string) =>
	part !== "" && ` ${text} `.includes(` ${part} `);
// "C H A P T E R  O N E", as some covers and headings are set.
const letters = (text: string) => plain(text).replace(/ /g, "");

// What converters call the files they cut a book into, and what a chapter is
// called when nothing has a name for it.
const isFileName = (title: string) =>
	/\bsplit\b|\.x?html?$|^(index|part|section|text|titlepage)[\s_-]?\d*$/i.test(
		title.trim(),
	);

// Not what a picture is called.
const wordsOf = (block: BlockPayload) =>
	inlinesToText(block.inlines?.filter((inline) => inline.kind !== "image"))
		.replace(/\s+/g, " ")
		.trim();
const isEmpty = (block: BlockPayload) =>
	(block.kind === "heading" || block.kind === "paragraph") &&
	!wordsOf(block) &&
	!block.inlines?.some((inline) => inline.kind === "image");

/** Longer, and it is a sentence that happens to be a heading. */
const LONGEST_NAME = 90;

/**
 * How a chapter begins: with its title, from the contents list or from the page
 * itself, and not with both. skip: the blocks which that stands in for.
 */
export const chapterOpening = (
	title: string,
	blocks: BlockPayload[],
): ChapterName & { skip: number } => {
	const listed = chapterName(title);
	const own: { text: string; isHeading: boolean; next: number }[] = [];
	for (let i = 0; i < Math.min(blocks.length, 6); i++) {
		const block = blocks[i];
		if (isEmpty(block)) {
			continue;
		}
		const text = wordsOf(block);
		const isHeading = block.kind === "heading";
		// Many web novels have their title as an ordinary first line.
		const isTitleLine =
			text.length <= LONGEST_NAME &&
			(plain(text) === plain(title) ||
				plain(text) === plain(listed.name) ||
				plain(chapterName(text).label ?? "") ===
					plain(listed.label ?? listed.name));
		if (!text || !(isHeading || isTitleLine)) {
			break;
		}
		own.push({ text, isHeading, next: i + 1 });
	}

	/** used: how many of its own the title stands in for. */
	const open = (name: ChapterName, used: number) => {
		let skip = used > 0 ? own[used - 1].next : 0;
		while (skip < blocks.length && isEmpty(blocks[skip])) {
			skip++;
		}
		return { ...name, skip };
	};
	/** "Chapter 5", with its name in a heading of its own below. */
	const withName = (name: ChapterName, used: number) => {
		const next = own[used];
		return !name.label &&
			isOnlyLabel(name.name) &&
			next?.isHeading &&
			next.text.length <= LONGEST_NAME &&
			!isOnlyLabel(next.text)
			? open({ label: name.name, name: next.text }, used + 1)
			: open(name, used);
	};

	if (isFileName(title)) {
		return own.length > 0
			? withName(chapterName(own[0].text), 1)
			: open(listed, 0);
	}

	// From the top down, as long as nothing would be lost: what the title says too,
	// one line that says more, and a number above it.
	const wanted = plain(title);
	let shown = listed;
	let above: string | undefined;
	let isFuller = false;
	let used = 0;
	for (const [i, { text }] of own.entries()) {
		const line = plain(text);
		if (holds(wanted, line) || letters(text) === letters(title)) {
			used = i + 1;
		} else if (
			!isFuller &&
			text.length <= LONGEST_NAME &&
			(holds(line, wanted) ||
				(isOnlyLabel(listed.name) && holds(line, plain(listed.name))))
		) {
			shown = chapterName(text);
			isFuller = true;
			used = i + 1;
		} else if (i === 0 && isOnlyLabel(text)) {
			above = text;
		} else {
			break;
		}
	}
	const digits = (text = "") => text.replace(/\D/g, "");
	const isRepeated =
		digits(above) !== "" && digits(above) === digits(shown.label ?? shown.name);
	return withName(
		used > 0 && !isRepeated && !shown.label
			? { ...shown, label: above }
			: shown,
		used,
	);
};
