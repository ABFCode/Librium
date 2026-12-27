import type { Block, Inline } from "@abfcode/spine";

// Some converters, and most sites with web novels, put a whole chapter in one
// paragraph, with two line breaks where the next should begin. Others leave
// markup in the words, of HTML or of Markdown.

const MARKUP: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	"#39": "'",
	nbsp: "\u00a0",
};
export const withoutMarkup = (text: string) =>
	/<br|&(?:#39|\w+);/i.test(text)
		? text
				.replace(/<br\s*\/?>/gi, "\n")
				.replace(
					/&(?:amp;)*(amp|lt|gt|quot|#39|nbsp);/g,
					(_, name) => MARKUP[name],
				)
		: text;

// "**Name:**" and "*really*", as translations made with a machine have them. No
// space inside the stars, or it is a row of them, or a note's sign. No letter or
// digit outside, or it is "f*ck this sh*t" and "2*3*4".
const STARS = /(\*{1,3})(?![\s*])([^*\n]*[^\s*])\1(?!\*)/g;
const IN_WORD = /[a-z\d\u00c0-\u024f]/i;
const withStyles = (inline: Inline): Inline[] => {
	const { text = "" } = inline;
	const parts: Inline[] = [];
	let from = 0;
	const keep = (to: number) => {
		if (to > from) {
			parts.push({ ...inline, text: text.slice(from, to) });
		}
	};
	STARS.lastIndex = 0;
	for (let found = STARS.exec(text); found; found = STARS.exec(text)) {
		const [all, stars, words] = found;
		const end = found.index + all.length;
		if (
			IN_WORD.test(text[found.index - 1] ?? "") ||
			IN_WORD.test(text[end] ?? "")
		) {
			// The next pair may begin with the second of these.
			STARS.lastIndex = end - stars.length;
			continue;
		}
		keep(found.index);
		parts.push({
			...inline,
			text: words,
			...(stars.length > 1 ? { strong: true } : {}),
			...(stars.length !== 2 ? { emph: true } : {}),
		});
		from = end;
	}
	keep(text.length);
	return parts;
};

const isSpace = ({ kind, text }: Inline) => kind === "text" && !text?.trim();

const needsCare = ({ kind, text = "" }: Inline, i: number) =>
	kind === "text" && (/[\n*&<]/.test(text) || (i === 0 && /^\s/.test(text)));

/** Without the line breaks and spaces around it. They were there to indent. */
const trimmed = (line: Inline[]): Inline[] => {
	const from = line.findIndex((inline) => !isSpace(inline));
	const to = line.findLastIndex((inline) => !isSpace(inline));
	const [first, ...others] = line.slice(from, to + 1);
	return first?.kind === "text"
		? [{ ...first, text: first.text?.trimStart() }, ...others]
		: [first, ...others];
};

// What a translator, or its machine, noted before a title: "<chapter> Rain (3)".
// Not "<Episode> was the name of it".
const NOTE = /^\s*<(?:[Cc]hapter|[Ee]pisode)>\s*(?=[^\p{Ll}\s])/u;
const LONGEST_TITLE = 90;
const withoutNote = (block: Block): Block => {
	const [first, ...others] = block.inlines ?? [];
	if (first?.kind !== "text" || !NOTE.test(first.text ?? "")) {
		return block;
	}
	const line = [first, ...others].map(({ text = "" }) => text).join("");
	return line.length > LONGEST_TITLE
		? block
		: {
				...block,
				inlines: [{ ...first, text: first.text?.replace(NOTE, "") }, ...others],
			};
};

/** One paragraph for each that was meant. A single line break stays one. */
export const inParagraphs = (whole: Block): Block[] => {
	const block = withoutNote(whole);
	if (block.kind === "pre" || !block.inlines) {
		return [block];
	}
	// Nearly all of them.
	if (!block.inlines.some(needsCare)) {
		return [block];
	}
	const pieces = block.inlines.flatMap((inline) => {
		if (inline.kind !== "text" || inline.code) {
			return inline;
		}
		const text = withoutMarkup(inline.text ?? "");
		return text.includes("\n") && text !== "\n"
			? text
					.split(/(\n)/)
					.filter(Boolean)
					.flatMap((part) => withStyles({ ...inline, text: part }))
			: withStyles({ ...inline, text });
	});
	if (pieces.every(isSpace)) {
		// A blank line. The reader decides what it means.
		return [block];
	}
	if (block.kind !== "paragraph" && block.kind !== "blockquote") {
		return [{ ...block, inlines: trimmed(pieces) }];
	}
	const lines: Inline[][] = [[]];
	let breaks = 0;
	for (const piece of pieces) {
		if (!isSpace(piece)) {
			if (breaks > 1) {
				lines.push([]);
			}
			breaks = 0;
		} else if (piece.text === "\n") {
			breaks++;
		}
		lines[lines.length - 1].push(piece);
	}
	return lines
		.filter((line) => !line.every(isSpace))
		.map((line, i) => ({
			...block,
			// The element's name leads to where it began.
			...(i === 0 ? {} : { anchors: undefined, pause: undefined }),
			inlines: trimmed(line),
		}));
};
