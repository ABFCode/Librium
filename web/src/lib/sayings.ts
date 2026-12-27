import { isOrnament, readBlankLines } from "./blankLines";
import { type BlockPayload, blockToText } from "./blockText";
import { chapterOpening } from "./chapterOpening";

// What is said aloud of a chapter, sentence by sentence. Each knows where it stands,
// so that the page can show it and the place can be saved.

export type Saying = {
	block: number;
	// Counted in the block's text as it is shown. The same for the chapter's name,
	// which is not in it.
	from: number;
	to: number;
	// A row of a table or the words below a picture: the page shows only the block.
	isWhole?: boolean;
	text: string;
};

// Voices take a breath here at the latest. Some browsers stop in the middle of
// anything that takes them longer than 15 seconds.
const LONGEST = 240;
const SHORTEST = 24;
// A sign of these takes as long as three letters.
const DENSE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const breath = (text: string) => {
	const by = DENSE.test(text) ? 3 : 1;
	return { longest: LONGEST / by, shortest: SHORTEST / by };
};

type Piece = { from: number; to: number };

const segmenters = new Map<string, Intl.Segmenter | null>();
const segmenterFor = (language: string) => {
	if (!segmenters.has(language)) {
		try {
			segmenters.set(
				language,
				new Intl.Segmenter(language, { granularity: "sentence" }),
			);
		} catch {
			// Firefox before 125, or a language that isn't one.
			segmenters.set(language, null);
		}
	}
	return segmenters.get(language);
};
const ENDS = /[.!?…。！？]+["'”’」』)\]]*\s+|[。！？]+["'”’」』)\]]*/g;

const sentencesIn = (text: string, language: string): Piece[] => {
	const segmenter = segmenterFor(language);
	if (segmenter) {
		return [...segmenter.segment(text)].map(({ index, segment }) => ({
			from: index,
			to: index + segment.length,
		}));
	}
	const pieces: Piece[] = [];
	let from = 0;
	for (const { 0: end, index } of text.matchAll(ENDS)) {
		pieces.push({ from, to: index + end.length });
		from = index + end.length;
	}
	return from < text.length ? [...pieces, { from, to: text.length }] : pieces;
};

/** Cut after a comma or the like, or else between two words. */
const inBreaths = (text: string, { from, to }: Piece): Piece[] => {
	const pieces: Piece[] = [];
	const { longest } = breath(text);
	let start = from;
	while (to - start > longest) {
		const part = text.slice(start, start + longest);
		const comma = Math.max(
			...[", ", "; ", ": ", " – ", "— ", "，", "、", "；"].map(
				(sign) => part.lastIndexOf(sign) + sign.length,
			),
		);
		const space = part.lastIndexOf(" ") + 1;
		const end = comma > longest * 0.4 ? comma : space > 0 ? space : part.length;
		pieces.push({ from: start, to: start + end });
		start += end;
	}
	return [...pieces, { from: start, to }];
};

const HAS_WORDS = /[\p{L}\p{N}]/u;

/** Very short ones go with the next: "No." alone is a pause without need. */
const joined = (text: string, pieces: Piece[]) => {
	const out: Piece[] = [];
	const { longest, shortest } = breath(text);
	for (const piece of pieces) {
		const last = out.at(-1);
		const isShort =
			last &&
			(last.to - last.from < shortest ||
				!HAS_WORDS.test(text.slice(piece.from, piece.to)));
		if (last && isShort && piece.to - last.from <= longest) {
			last.to = piece.to;
		} else {
			out.push({ ...piece });
		}
	}
	return out;
};

export const piecesOf = (text: string, language: string): Piece[] =>
	joined(
		text,
		sentencesIn(text, language).flatMap((piece) => inBreaths(text, piece)),
	).filter(({ from, to }) => HAS_WORDS.test(text.slice(from, to)));

/** The text as a page counts it. The numbers of notes are silent. */
const spokenOf = (block: BlockPayload) =>
	(block.inlines ?? [])
		.map((run) => {
			const { text = "" } = run;
			if (run.kind === "image") {
				return "";
			}
			const isNote =
				((run.sup || run.sub) && /^[\s\d*†‡()[\]]+$/.test(text)) ||
				(run.kind === "link" && /^[[(]?[\d*†‡]{1,4}[\])]?$/.test(text));
			return isNote ? " ".repeat(text.length) : text;
		})
		.join("");
/** What a voice would spell out, or stumble over. As long as before. */
const forVoice = (text: string) =>
	text
		.replace(/[*_~#=|<>{}\\^•◆◇■□●○★☆※]/g, " ")
		.replace(/\bhttps?:\/\/\S+/g, (address) => " ".repeat(address.length))
		.replace(/([!?])\1+/g, (signs) => signs[0].padEnd(signs.length));

type ChapterArgs = {
	title: string;
	// Of the whole section, corrected.
	blocks: BlockPayload[];
	from?: number;
	to?: number;
	front?: number;
	language: string;
};

/** All that is said of a chapter, its name first. */
export const sayingsOf = ({
	title,
	blocks,
	from = 0,
	to = blocks.length,
	front = 0,
	language,
}: ChapterArgs): Saying[] => {
	const { blank } = readBlankLines(blocks);
	const top = Math.max(from, front);
	const {
		label,
		name,
		skip,
		at = 0,
	} = chapterOpening(title, blocks.slice(top, to));
	const heading = [label, name].filter(Boolean).join(". ").trim();
	const sayings: Saying[] = [];
	const say = (i: number) => {
		const block = blocks[i];
		if (blank.has(i) || block.kind === "hr" || isOrnament(block)) {
			return;
		}
		if (block.table || block.figure) {
			// Row by row, and the page shows only which table it is. Of a picture
			// only what stands below it.
			const words = block.table
				? blockToText(block)
				: blockToText({ kind: "paragraph", inlines: block.figure?.caption });
			for (const line of words.split("\n")) {
				const text = forVoice(line).trim();
				if (HAS_WORDS.test(text)) {
					sayings.push({ block: i, from: 0, to: 0, isWhole: true, text });
				}
			}
			return;
		}
		const text = spokenOf(block);
		for (const piece of piecesOf(text, language)) {
			const words = forVoice(text.slice(piece.from, piece.to))
				.replace(/[\u00ad\u200b\u2060\ufeff]/g, "")
				.replace(/\s+/g, " ")
				.trim();
			if (HAS_WORDS.test(words)) {
				sayings.push({ block: i, ...piece, text: words });
			}
		}
	};
	const sayName = () => {
		if (HAS_WORDS.test(heading)) {
			sayings.push({ block: top + at, from: 0, to: 0, text: heading });
		}
	};
	for (let i = from; i < top + at; i++) {
		say(i);
	}
	sayName();
	for (let i = top + skip; i < to; i++) {
		say(i);
	}
	return sayings;
};

/** The first one that isn't wholly before a place. */
export const sayingAt = (
	sayings: Saying[],
	place: { blockIndex: number; offset: number },
) => {
	const found = sayings.findIndex(
		({ block, to, isWhole }) =>
			block > place.blockIndex ||
			(block === place.blockIndex &&
				(isWhole || (to === 0 ? place.offset === 0 : to > place.offset))),
	);
	return found < 0 ? Math.max(0, sayings.length - 1) : found;
};

/**
 * The language to read in. Files of translated novels often still say the one they
 * were translated from, so the writing decides first.
 */
export const languageOf = (text: string, said: string | undefined) => {
	const count = (signs: RegExp) => text.match(signs)?.length ?? 0;
	const letters = count(/\p{L}/gu) || 1;
	const known = said?.toLowerCase().split(/[-_]/)[0] ?? "";
	const isMostly = (signs: RegExp) => count(signs) > letters * 0.3;
	if (isMostly(/[\u3040-\u30ff]/g)) return "ja";
	if (isMostly(/[\uac00-\ud7af]/g)) return "ko";
	if (isMostly(/[\u3400-\u9fff]/g)) return known === "ja" ? "ja" : "zh";
	if (isMostly(/\p{Script=Cyrillic}/gu)) {
		return ["uk", "bg", "sr", "be", "mk"].includes(known) ? known : "ru";
	}
	if (isMostly(/\p{Script=Greek}/gu)) return "el";
	if (isMostly(/\p{Script=Arabic}/gu)) return known === "fa" ? "fa" : "ar";
	if (isMostly(/\p{Script=Hebrew}/gu)) return "he";
	if (isMostly(/\p{Script=Devanagari}/gu)) return "hi";
	if (isMostly(/\p{Script=Thai}/gu)) return "th";
	const isLatin = ![
		"",
		"ja",
		"ko",
		"zh",
		"ru",
		"uk",
		"el",
		"ar",
		"fa",
		"he",
		"hi",
		"th",
		"und",
		"mul",
	].includes(known);
	return isLatin && /^[a-z]{2,3}$/.test(known) && !isEnglish(text)
		? known
		: "en";
};
const isEnglish = (text: string) => {
	const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
	const usual = words.filter((word) =>
		["the", "and", "of", "to", "was", "his", "her", "that", "with"].includes(
			word,
		),
	);
	return usual.length > words.length * 0.12;
};
