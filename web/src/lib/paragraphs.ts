import type { Block, Inline } from "@abfcode/spine";

// Some converters, and most sites with web novels, put a whole chapter in one
// paragraph, with two line breaks where the next should begin. Others leave
// markup in the words.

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

const isSpace = ({ kind, text }: Inline) => kind === "text" && !text?.trim();

/** Without the line breaks and spaces around it. They were there to indent. */
const trimmed = (line: Inline[]): Inline[] => {
	const from = line.findIndex((inline) => !isSpace(inline));
	const to = line.findLastIndex((inline) => !isSpace(inline));
	const [first, ...others] = line.slice(from, to + 1);
	return first?.kind === "text"
		? [{ ...first, text: first.text?.trimStart() }, ...others]
		: [first, ...others];
};

/** One paragraph for each that was meant. A single line break stays one. */
export const inParagraphs = (block: Block): Block[] => {
	if (block.kind === "pre" || !block.inlines) {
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
					.map((part) => ({ ...inline, text: part }))
			: { ...inline, text };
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
