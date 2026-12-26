import { type BlockPayload, inlinesToText } from "./blockText";
import { type ChapterName, chapterName, isOnlyLabel } from "./chapterName";

const ONES =
	"one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
		" ",
	);
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER = new RegExp(
	`\\b(?:(${TENS.join("|")})(?: (${ONES.slice(0, 9).join("|")}))?|(${ONES.join("|")}))\\b`,
	"g",
);

/** In small letters without signs, and with numbers in digits. */
const plain = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim()
		.replace(/\b0+(?=\d)/g, "")
		.replace(NUMBER, (_, ten, one, small) =>
			String(
				ten
					? TENS.indexOf(ten) * 10 + 20 + ONES.indexOf(one) + 1
					: ONES.indexOf(small) + 1,
			),
		);
const holds = (text: string, part: string) =>
	part !== "" && ` ${text} `.includes(` ${part} `);
// "C H A P T E R  O N E", as some covers and headings are set.
const letters = (text: string) =>
	text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** "Run!" is said by someone, also in the chapter "Run". */
const isSentence = (title: string, text: string) =>
	/[.!?…"”’]$/.test(text) &&
	!title.trim().endsWith(text.slice(-1)) &&
	!isOnlyLabel(text) &&
	letters(text) !== letters(title);

/** Only its number, or all of it but that. */
const isMostOf = (title: string, text: string) =>
	holds(plain(title), plain(text)) &&
	(/^\d+$/.test(plain(text)) || text.length >= title.length * 0.6);

/** The same without the spaces, for writing that has none. */
const isWithin = (title: string, text: string) =>
	/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text) &&
	letters(text).length > 3 &&
	letters(title).includes(letters(text));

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
	block.kind === "hr" ||
	((block.kind === "heading" || block.kind === "paragraph") &&
		!wordsOf(block) &&
		!block.inlines?.some((inline) => inline.kind === "image"));
const isPicture = (block: BlockPayload) =>
	block.kind === "figure"
		? !block.figure?.caption.length
		: !wordsOf(block) &&
			Boolean(block.inlines?.some((inline) => inline.kind === "image"));

/** Longer, and it is a sentence that happens to be a heading. */
const LONGEST_NAME = 90;

export type Opening = ChapterName & {
	// The first block after it.
	skip: number;
	// The block it stands before, if there is something above it.
	at?: number;
};

/**
 * How a chapter begins: with its title, from the contents list or from the page
 * itself, and not with both. It stands in for the blocks from "at" to "skip".
 */
export const chapterOpening = (
	title: string,
	blocks: BlockPayload[],
): Opening => {
	const listed = chapterName(title);
	const own: {
		text: string;
		isHeading: boolean;
		at: number;
		next: number;
	}[] = [];
	const top = blocks.findIndex((block) => !isEmpty(block) && !isPicture(block));
	for (let i = Math.max(0, top); i < Math.min(blocks.length, top + 6); i++) {
		const block = blocks[i];
		if (isEmpty(block)) {
			continue;
		}
		const text = wordsOf(block);
		const isHeading = block.kind === "heading";
		// Many web novels have their title as an ordinary first line.
		const line = plain(text);
		const said = own.map((earlier) => plain(earlier.text)).join(" ");
		const isTitleLine =
			text.length <= LONGEST_NAME &&
			!isSentence(title, text) &&
			(line === plain(title) ||
				letters(text) === letters(title) ||
				isOnlyLabel(text) ||
				(!said && isMostOf(title, text)) ||
				["chapter", "episode"].includes(
					plain(text).replace(` ${plain(title)}`, ""),
				) ||
				// It goes on where the line above left off.
				(said && holds(plain(title), `${said} ${line}`)) ||
				line === plain(listed.name) ||
				isWithin(title, text) ||
				plain(chapterName(text).label ?? "") ===
					plain(listed.label ?? listed.name));
		if (!text || !(isHeading || isTitleLine)) {
			break;
		}
		own.push({ text, isHeading, at: i, next: i + 1 });
	}

	/** The title in place of some lines of its own, or above all of them. */
	const open = (name: ChapterName, from: number, to: number): Opening => {
		const at = to > from ? own[from].at : 0;
		let skip = to > from ? own[to - 1].next : 0;
		while (skip < blocks.length && isEmpty(blocks[skip])) {
			skip++;
		}
		return blocks.slice(0, at).every(isEmpty)
			? { ...name, skip }
			: { ...name, skip, at };
	};
	/** "Chapter 5", with its name in a heading of its own below. */
	const withName = (name: ChapterName, from: number, to: number) => {
		const next = own[to];
		return !name.label &&
			isOnlyLabel(name.name) &&
			next?.isHeading &&
			next.text.length <= LONGEST_NAME &&
			!isOnlyLabel(next.text)
			? open({ label: name.name, name: next.text }, from, to + 1)
			: open(name, from, to);
	};

	if (isFileName(title)) {
		return own.length > 0
			? withName(chapterName(own[0].text), 0, 1)
			: open(listed, 0, 0);
	}

	// Downwards from a line, as long as nothing would be lost: what the title says
	// too, one line that says more, and a number above it.
	const wanted = plain(title);
	const openFrom = (from: number): Opening | null => {
		let shown = listed;
		let above: string | undefined;
		let isFuller = false;
		let to = from;
		for (let i = from; i < own.length; i++) {
			const { text } = own[i];
			const line = plain(text);
			if (
				holds(wanted, line) ||
				letters(text) === letters(title) ||
				isWithin(title, text)
			) {
				to = i + 1;
			} else if (
				!isFuller &&
				text.length <= LONGEST_NAME &&
				(holds(line, wanted) ||
					(isOnlyLabel(listed.name) && holds(line, plain(listed.name))))
			) {
				shown = chapterName(text);
				isFuller = true;
				to = i + 1;
			} else if (i === from && isOnlyLabel(text)) {
				above = text;
			} else {
				break;
			}
		}
		if (to === from) {
			return null;
		}
		const digits = (text = "") => text.replace(/\D/g, "");
		const isRepeated =
			digits(above) !== "" &&
			digits(above) === digits(shown.label ?? shown.name);
		return withName(
			!isRepeated && !shown.label ? { ...shown, label: above } : shown,
			from,
			to,
		);
	};
	// The name of a part may stand above that of its first chapter.
	for (let from = 0; from < own.length; from++) {
		const opening = openFrom(from);
		if (opening) {
			return opening;
		}
	}
	return withName(listed, 0, 0);
};
