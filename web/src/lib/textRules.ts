import {
	type BlockPayload,
	blockToText,
	type InlinePayload,
} from "./blockText";
import type { LocalTextRule } from "./db";

// Corrections for translated novels: a name that is wrong all through a series, or
// a line that is in every chapter. They only change what is shown. The text on the
// device stays as it is, and so does the number of its blocks, because saved places
// and the percentage count in those.

export type TextRule = Pick<
	LocalTextRule,
	"find" | "replace" | "isLine" | "createdAt"
>;

/** Where the text was changed: from here to there, in the book's own words. */
type Edit = { from: number; to: number; text: string; rule?: TextRule };

// Written without spaces between words, so a name has other letters beside it.
const NO_SPACES =
	"\\u0e00-\\u0eff\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff";
const IN_WORD = new RegExp(`(?![${NO_SPACES}])[\\p{L}\\p{N}]`, "u");
const isWordEnd = (sign: string | undefined) =>
	Boolean(sign && IN_WORD.test(sign));
// Signs that nobody sees, and that some sites put into words.
const UNSEEN = "\\u00ad\\u200b-\\u200d\\u2060\\ufeff";
const HAS_UNSEEN = new RegExp(`[${UNSEEN}]`);
const ALL_UNSEEN = new RegExp(`[${UNSEEN}]`, "g");

// "Lin's" and "Lin-ssi" are Lin. "Xi'an", "can't" and "Seo-yeon" are other words.
const ENDINGS = "(?:s|d|ll|re|ve|m)(?!\\p{L})";
const HONORIFICS =
	"(?:ssi|nim|hyung|hyungnim|noona|nuna|oppa|unnie|eonni|ah|ya|yah|gun|yang|san|kun|chan|sama|sensei|senpai|dono|shi|ge|gege|jie|jiejie|di|didi|mei|meimei|er|xiong)(?!\\p{L})";
const wordStart = (sign: string) =>
	[
		`(?<!(?![${NO_SPACES}])[\\p{L}\\p{N}\\p{M}])`,
		/\p{Ll}/u.test(sign) ? "(?<!\\p{L}[-'\u2019])" : "",
		/\p{N}/u.test(sign) ? "(?<!\\p{N}[.,])" : "",
	].join("");
const wordEnd = (sign: string) =>
	[
		`(?!(?![${NO_SPACES}])[\\p{L}\\p{N}\\p{M}])`,
		/\p{L}/u.test(sign)
			? `(?!['\u2019\u02bc](?!${ENDINGS})\\p{L})(?!-(?!${HONORIFICS})\\p{Ll})`
			: "(?![.,]\\p{N})",
	].join("");

const plainSigns = (text: string) =>
	text
		.replace(/[\u2018\u2019\u02bc]/g, "'")
		.replace(/[\u201c\u201d]/g, '"')
		.replace(ALL_UNSEEN, "")
		.replace(/\s+/g, " ");
const hasCapitals = (text: string) => text !== text.toLowerCase();

// What may follow: by the pattern of one sign, with what may follow that.
type Branch = { next: Map<string, Branch>; end?: string; depth: number };
const branch = (): Branch => ({ next: new Map(), depth: 0 });

const signsOf = (find: string) => {
	const anyCase = !hasCapitals(find);
	return [...plainSigns(find)].map((sign) => {
		if (sign === " ") return "\\s+";
		if (sign === "'") return "['\u2018\u2019\u02bc]";
		if (sign === '"') return '["\u201c\u201d]';
		const large = sign.toUpperCase();
		if (anyCase && large !== sign && large.toLowerCase() === sign) {
			return `[${sign}${large}]`;
		}
		return sign.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
	});
};
const patternOf = ({ next, end }: Branch): string => {
	const ways = [...next]
		.sort(([, a], [, b]) => b.depth - a.depth)
		.map(([sign, after]) => sign + patternOf(after));
	if (end !== undefined) {
		ways.push(end);
	}
	return ways.length === 1 ? ways[0] : `(?:${ways.join("|")})`;
};
/**
 * One pattern for all of them, the longest first. Those that begin alike share that
 * part: hundreds, one beside the other, are too slow for a phone.
 */
const patternFor = (all: string[], between: string) => {
	const roots = new Map<string, Branch>();
	for (const find of all) {
		const plain = [...plainSigns(find)];
		const signs = signsOf(find);
		const start = isWordEnd(plain[0]) ? wordStart(plain[0]) : "";
		let at = roots.get(start) ?? branch();
		roots.set(start, at);
		at.depth = Math.max(at.depth, signs.length);
		for (const [i, sign] of signs.entries()) {
			const part = i > 0 ? between + sign : sign;
			const after = at.next.get(part) ?? branch();
			at.next.set(part, after);
			at = after;
			at.depth = Math.max(at.depth, signs.length - i - 1);
		}
		const last = plain.at(-1) ?? "";
		at.end = isWordEnd(last) ? wordEnd(last) : "";
	}
	return new RegExp(
		[...roots]
			.sort(([, a], [, b]) => b.depth - a.depth)
			.map(([start, root]) => start + patternOf(root))
			.join("|"),
		"gu",
	);
};
type Found = { from: number; words: string };
const HAS_NO_SPACES = new RegExp(`[${NO_SPACES}]`);
const WORDS = /[\p{L}\p{N}]+/gu;
const LATIN_WORDS = new RegExp(`(?:(?![${NO_SPACES}])[\\p{L}\\p{N}])+`, "gu");
const firstWord = (text: string) => {
	const [word] = text.match(LATIN_WORDS) ?? [];
	return word && text.startsWith(word) ? word.toLowerCase() : undefined;
};

/** Zero signs long: whether a word can begin or end there. Few, for all phrases. */
const edges = new Map<string, RegExp>();
const isEdge = (pattern: string, text: string, at: number) => {
	let edge = edges.get(pattern);
	if (!edge) {
		edge = new RegExp(pattern, "yu");
		edges.set(pattern, edge);
	}
	edge.lastIndex = at;
	return edge.test(text);
};
type Phrase = { signs: string[]; anyCase: boolean };
/** Where it ends, if it is there. The same rules as in the patterns above. */
const endOf = (text: string, from: number, { signs, anyCase }: Phrase) => {
	let at = from;
	for (const sign of signs) {
		if (sign === " ") {
			const before = at;
			while (/\s/.test(text[at] ?? "")) {
				at++;
			}
			if (at === before) {
				return -1;
			}
			continue;
		}
		const next = text.slice(at, at + sign.length);
		if (
			next !== sign &&
			!(sign === "'" && /['\u2018\u2019\u02bc]/.test(next)) &&
			!(sign === '"' && /["\u201c\u201d]/.test(next)) &&
			!(anyCase && next.toLowerCase() === sign)
		) {
			return -1;
		}
		at += sign.length;
	}
	const [first] = signs;
	const last = signs.at(-1) ?? "";
	return isEdge(wordStart(first), text, from) &&
		(!isWordEnd(last) || isEdge(wordEnd(last), text, at))
		? at
		: -1;
};

/** Which of them are in a text, the longer of two that begin at the same place. */
const finder = (phrases: string[]) => {
	const make = (between: string, some: string[]) =>
		// With capitals and without are looked for apart. A longer one of either
		// kind could not be seen behind a shorter one of the other.
		[some.filter(hasCapitals), some.filter((phrase) => !hasCapitals(phrase))]
			.filter((kind) => kind.length > 0)
			.map((kind) => patternFor(kind, between));
	// By the word they begin with. A text is gone through word by word, and that
	// takes as long for a thousand corrections as for one.
	const byWord = new Map<string, Phrase[]>();
	const others: string[] = [];
	for (const phrase of phrases) {
		const word = firstWord(plainSigns(phrase));
		if (word) {
			const signs = [...plainSigns(phrase)];
			const some = byWord.get(word) ?? [];
			some.push({ signs, anyCase: !hasCapitals(phrase) });
			byWord.set(word, some);
		} else {
			others.push(phrase);
		}
	}
	const anywhere = make("", others);
	let careful: RegExp[] | undefined;
	const all = (some: RegExp[], text: string) =>
		some.flatMap((pattern) =>
			[...text.matchAll(pattern)].map(({ 0: words, index }) => ({
				from: index,
				words,
			})),
		);
	return (text: string): Found[] => {
		let found: Found[];
		if (HAS_UNSEEN.test(text)) {
			careful ??= make(`[${UNSEEN}]*`, phrases);
			found = all(careful, text);
		} else {
			found = all(anywhere, text);
			const words = HAS_NO_SPACES.test(text) ? LATIN_WORDS : WORDS;
			for (const { 0: word, index } of byWord.size > 0
				? text.matchAll(words)
				: []) {
				for (const phrase of byWord.get(word.toLowerCase()) ?? []) {
					const end = endOf(text, index, phrase);
					if (end > 0) {
						found.push({ from: index, words: text.slice(index, end) });
					}
				}
			}
		}
		if (found.length < 2) {
			return found;
		}
		found.sort((a, b) => a.from - b.from || b.words.length - a.words.length);
		let end = 0;
		return found.filter(({ from, words }) => {
			if (from < end) {
				return false;
			}
			end = from + words.length;
			return true;
		});
	};
};

const lineOf = (text: string) => plainSigns(text).trim().toLowerCase();

const applied = (text: string, edits: Edit[]) => {
	let out = "";
	let at = 0;
	for (const { from, to, text: next } of edits) {
		out += text.slice(at, from) + next;
		at = to;
	}
	return out + text.slice(at);
};

/** An image within a line. No phrase goes across one. */
const PICTURE = "\ufffc";
const textOf = ({ kind, text = "" }: InlinePayload) =>
	kind === "image" ? PICTURE : text;
/** The same, but the number of a note is no part of the word before it. */
const wordsOf = (runs: InlinePayload[]) =>
	runs
		.map((run) => {
			const text = textOf(run);
			const isNote =
				run.sup ||
				run.sub ||
				(run.kind === "link" && /^[[(]?[\d*†‡]{1,4}[\])]?$/.test(text));
			return isNote ? "\ufffb".repeat(text.length) : text;
		})
		.join("");

export type Cleaner = {
	// Whether there is nothing to correct.
	isIdle: boolean;
	editsIn: (text: string) => Edit[];
	text: (text: string) => string;
	blocks: (blocks: BlockPayload[]) => BlockPayload[];
	/** Whether a line with this text is left out. */
	hides: (text: string) => boolean;
};

const IDLE: Cleaner = {
	isIdle: true,
	editsIn: () => [],
	text: (text) => text,
	blocks: (blocks) => blocks,
	hides: () => false,
};

/**
 * All corrections at once, each on the book's own words: what one of them writes is
 * not corrected by the next. Where two fit, the longer one counts, and of the same
 * words the newer one.
 */
export const makeCleaner = (rules: TextRule[]): Cleaner => {
	const lines = new Set<string>();
	const phrases = new Map<string, TextRule>();
	const byAge = [...rules].sort((a, b) => a.createdAt - b.createdAt);
	for (const rule of byAge) {
		if (!rule.find.trim()) {
			continue;
		}
		if (rule.isLine) {
			lines.add(lineOf(rule.find));
		} else {
			phrases.set(plainSigns(rule.find.trim()), rule);
		}
	}
	if (lines.size + phrases.size === 0) {
		return IDLE;
	}
	const find = phrases.size > 0 ? finder([...phrases.keys()]) : null;

	const editsIn = (text: string): Edit[] => {
		const edits: Edit[] = [];
		for (const { words: found, from } of find?.(text) ?? []) {
			const key = plainSigns(found);
			const rule = phrases.get(key) ?? phrases.get(key.toLowerCase());
			if (rule) {
				const { replace } = rule;
				// "sect leader" also corrects the "Sect leader" that begins a sentence.
				const isLarge =
					!hasCapitals(rule.find) && found[0] !== found[0].toLowerCase();
				edits.push({
					from,
					to: from + found.length,
					text: isLarge
						? replace.charAt(0).toUpperCase() + replace.slice(1)
						: replace,
					rule,
				});
			}
		}
		return edits;
	};

	/** A phrase can begin in one run and end in the next, in italics. */
	const inlines = (runs: InlinePayload[]): InlinePayload[] => {
		const edits = editsIn(wordsOf(runs));
		if (edits.length === 0) {
			return runs;
		}
		let start = 0;
		return runs.map((run) => {
			const from = start;
			const own = textOf(run);
			const to = from + own.length;
			start = to;
			const here = edits.filter((edit) => edit.from < to && edit.to > from);
			if (run.kind === "image" || here.length === 0) {
				return run;
			}
			return {
				...run,
				text: applied(
					own,
					here.map((edit) => ({
						from: Math.max(0, edit.from - from),
						to: Math.min(own.length, edit.to - from),
						// All of it goes where it begins.
						text: edit.from >= from ? edit.text : "",
					})),
				),
			};
		});
	};

	const hides = (text: string) => lines.size > 0 && lines.has(lineOf(text));
	const isHidden = (block: BlockPayload) =>
		!block.table &&
		!block.figure &&
		Boolean(block.inlines?.length) &&
		!block.inlines?.some(({ kind }) => kind === "image") &&
		hides(blockToText(block));

	const one = (block: BlockPayload): BlockPayload => {
		if (isHidden(block)) {
			return { ...block, inlines: [], isHidden: true };
		}
		if (block.table) {
			const rows = block.table.rows.map((row) => ({
				...row,
				cells: row.cells.map((cell) => ({
					...cell,
					inlines: inlines(cell.inlines),
				})),
			}));
			return { ...block, table: { ...block.table, rows } };
		}
		if (block.figure) {
			const caption = inlines(block.figure.caption);
			return { ...block, figure: { ...block.figure, caption } };
		}
		if (!block.inlines) {
			return block;
		}
		const next = inlines(block.inlines);
		if (next === block.inlines) {
			return block;
		}
		// All of it was left out. That is no pause between two scenes.
		const isEmptied =
			!next.some((run) => run.kind === "image" || run.text?.trim()) &&
			block.inlines.some((run) => run.text?.trim());
		return isEmptied
			? { ...block, inlines: [], isHidden: true }
			: { ...block, inlines: next };
	};

	return {
		isIdle: false,
		editsIn,
		text: (text) => applied(text, editsIn(text)),
		blocks: (blocks) => blocks.map(one),
		hides,
	};
};

type BookOf = { bookId: string; series?: string };
/**
 * Whether a correction is meant for this book. seriesOf: what the series of the book
 * it was made in is called by now.
 */
export const isFor = (
	rule: Pick<LocalTextRule, "bookId" | "series">,
	book: BookOf | undefined,
	seriesOf: (bookId: string) => string | undefined = () => undefined,
) =>
	Boolean(book) &&
	(rule.bookId === book?.bookId ||
		Boolean(
			rule.series &&
				book?.series &&
				isSame(seriesOf(rule.bookId) || rule.series, book.series),
		));
const isSame = (a: string, b: string) =>
	a.trim().toLowerCase() === b.trim().toLowerCase();

/** The corrections of a book that are in use. */
export const inUse = <
	T extends Pick<LocalTextRule, "bookId" | "series" | "deletedAt" | "isOff">,
>(
	rules: T[],
	book: BookOf | undefined,
	seriesOf?: (bookId: string) => string | undefined,
) =>
	rules.filter(
		(rule) => !rule.deletedAt && !rule.isOff && isFor(rule, book, seriesOf),
	);

/** From a place in the shown text to the one in the book's own words, and back. */
export const placesIn = (edits: Edit[]) => {
	const shift = (at: number, isEnd: boolean, toOwn: boolean) => {
		let moved = 0;
		for (const { from, to, text } of edits) {
			const [start, end] = toOwn
				? [from + moved, from + moved + text.length]
				: [from, to];
			if (at < start || (at === start && !(isEnd && start === end))) {
				break;
			}
			const by = text.length - (to - from);
			if (at < end) {
				// Within a corrected name: all of it.
				if (toOwn) {
					return isEnd ? to : from;
				}
				return from + moved + (isEnd ? text.length : 0);
			}
			moved += by;
		}
		return toOwn ? at - moved : at + moved;
	};
	return {
		toOwn: (at: number, isEnd = false) => shift(at, isEnd, true),
		toShown: (at: number, isEnd = false) => shift(at, isEnd, false),
	};
};

/** Where one correction would do something, beside others that may come first. */
export const placesOf = (rule: TextRule, others: TextRule[]) => {
	const cleaner = makeCleaner([...others, rule]);
	return (text: string): Edit[] =>
		rule.isLine
			? cleaner.hides(text)
				? [{ from: 0, to: text.length, text: "" }]
				: []
			: cleaner.editsIn(text).filter((edit) => edit.rule === rule);
};

/** Whether these words are just what a correction is about. */
export const isAbout = (rule: TextRule, words: string) => {
	const text = words.trim();
	const [edit] = placesOf(rule, [])(text);
	return Boolean(text) && edit?.from === 0 && edit.to === text.length;
};

const count = (text: string, sign: string) => text.split(sign).length - 1;
/** Counted without the pictures, as a page counts, and with them. */
const withPictures = (text: string, at: number, isEnd: boolean) => {
	let seen = 0;
	for (let i = 0; i < text.length; i++) {
		if (seen === at && (isEnd || text[i] !== PICTURE)) {
			return i;
		}
		seen += text[i] === PICTURE ? 0 : 1;
	}
	return text.length;
};

/** What was picked in a block as it is shown, in the book's own words. */
export const ownWords = (
	block: BlockPayload,
	cleaner: Cleaner,
	{ from, to }: { from: number; to: number },
) => {
	const own = (block.inlines ?? []).map(textOf).join("");
	const edits = cleaner.editsIn(wordsOf(block.inlines ?? []));
	const shown = applied(own, edits);
	const { toOwn } = placesIn(edits);
	const start = toOwn(withPictures(shown, from, false));
	const end = Math.max(start, toOwn(withPictures(shown, to, true), true));
	const before = own.slice(0, start);
	const text = own.slice(start, end);
	return {
		from: start - count(before, PICTURE),
		to: end - count(before + text, PICTURE),
		text: text.replaceAll(PICTURE, ""),
	};
};

/** The other way: a part of the book's own words, in the text as it is shown. */
export const shownWords = (
	block: BlockPayload,
	cleaner: Cleaner,
	{ from, to }: { from: number; to: number },
) => {
	const own = (block.inlines ?? []).map(textOf).join("");
	const edits = cleaner.editsIn(wordsOf(block.inlines ?? []));
	const shown = applied(own, edits);
	const { toShown } = placesIn(edits);
	const start = toShown(withPictures(own, from, false));
	const end = Math.max(start, toShown(withPictures(own, to, true), true));
	return {
		from: start - count(shown.slice(0, start), PICTURE),
		to: end - count(shown.slice(0, end), PICTURE),
	};
};
