import { type BlockPayload, blockToText } from "./blockText";

// The chapters within one entry of the contents list. Some lists have a single
// entry for a whole novel, or one for each novel of a trilogy.

export type Part = { title: string; from: number };

/** An hour of reading. Shorter, and it is a chapter whatever it has in it. */
const LONG = 60_000;
// Numbers alone can count the scenes of a chapter, so it takes more than one.
const LONG_FOR_NUMBERS = 150_000;
// Shorter pieces are not chapters but items of a list.
const SHORTEST_MEAN = 4_000;
// And these are pages, unless they begin at the beginning.
const SHORTEST_NUMBERED = 8_000;
const FEWEST = 3;
// A list of chapters at the front has the same lines, one below the other.
const APART = 300;

const ONES =
	"one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
		" ",
	);
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };

const wordNumber = (words: string): number | undefined => {
	const [, hundreds, rest] =
		/^(?:(\w+) hundred)?(?: and)? ?(.*)$/.exec(words.replace(/[\s-]+/g, " ")) ??
		[];
	const base = hundreds ? 100 * (ONES.indexOf(hundreds) + 1) : 0;
	if (!rest) {
		return base || undefined;
	}
	const [first, second, ...more] = rest.split(" ");
	const ten = TENS.indexOf(first);
	const one = ONES.indexOf(ten < 0 ? first : (second ?? ""));
	if (more.length > 0 || (ten < 0 && (one < 0 || second))) {
		return undefined;
	}
	return second && one < 0
		? undefined
		: base + (ten < 0 ? 0 : ten * 10 + 20) + one + 1;
};
const romanNumber = (letters: string): number | undefined => {
	if (!/^(?=.)(c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(letters)) {
		return undefined;
	}
	const values = [...letters].map((letter) => ROMAN[letter]);
	return values.reduce(
		(sum, value, i) => sum + (value < (values[i + 1] ?? 0) ? -value : value),
		0,
	);
};
const numberIn = (text: string): number | undefined => {
	const small = text.toLowerCase().trim();
	return /^\d{1,4}$/.test(small)
		? Number(small)
		: (romanNumber(small) ?? wordNumber(small));
};

const LABEL =
	/^(chapter|chap|ch|episode|ep|part|book|section|act)[.:]?\s*(?=.)/i;
const NAMED =
	/^(prologue|epilogue|interlude|intermission|preface|foreword|introduction|afterword|acknowledge?ments|glossary|appendix|about the authors?)\b.{0,30}$/i;
const LONGEST_LINE = 80;

// Numbers that begin at 1 again and again count the scenes of each chapter, as
// long as anything else tells the chapters.
const beginsAnew = (run: Mark[]) =>
	run.some(({ n }, i) => i > 0 && n < run[i - 1].n);

type Mark = { at: number; n: number; style: string; title: string };

/** "Chapter Nine" of "Chapter Nine THE unconscious Jouster lay …" */
const labelled = (text: string): Omit<Mark, "at"> | null => {
	const [start = "", label] = LABEL.exec(text) ?? [];
	if (!label) {
		return null;
	}
	const words = text.slice(start.length).split(/[\s.:–—]+/, 5);
	for (const count of [5, 4, 3, 2, 1]) {
		const number = words.slice(0, count).join(" ");
		const n = words.length >= count ? numberIn(number) : undefined;
		if (n !== undefined) {
			return {
				n,
				style: label.toLowerCase(),
				title: text.slice(0, start.length + number.length),
			};
		}
	}
	return null;
};
const isInCapitals = (text: string) => {
	const letters = text.slice(0, 40).replace(/[^\p{L}]/gu, "");
	return letters.length > 3 && letters === letters.toUpperCase();
};

/** The number a line gives to what follows it. */
const markOf = (block: BlockPayload, text: string): Omit<Mark, "at"> | null => {
	if (block.kind === "list_item") {
		return null;
	}
	const isLine = text.length <= LONGEST_LINE;
	const bare = text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
	const alone = isLine && !/["“”‘’'!?]/.test(text) ? numberIn(bare) : undefined;
	if (alone !== undefined) {
		// "• 2 •" is not the "2" at the foot of a page.
		const signs = text.replace(bare, "").replace(/\s/g, "").slice(0, 2);
		const style = `alone ${signs} ${block.kind}${block.level ?? ""}`;
		return { n: alone, style, title: text };
	}
	const label = labelled(bare);
	if (label) {
		return isLine && !/[.!?…”"]$/.test(text)
			? { ...label, title: text }
			: label;
	}
	const [, listed] = /^(\d{1,4})(?:[.:)]| [-–—])\s+\S/.exec(bare) ?? [];
	if (listed) {
		const isTitle = isLine && !/[.!?,;”"’]$/.test(text);
		return isTitle || isInCapitals(text)
			? { n: Number(listed), style: "listed", title: cut(text) }
			: null;
	}
	const [, counted] = /^第?\s*(\d{1,4})\s*[章회화話话回]/.exec(bare) ?? [];
	return counted && isLine
		? { n: Number(counted), style: "counted", title: text }
		: null;
};
const cut = (text: string) =>
	text.length > LONGEST_LINE
		? `${text.slice(0, 60).replace(/\s+\S*$/, "")}…`
		: text;

/** The longest run of these that counts up, or begins anew in the next novel. */
const countingUp = (marks: Mark[]): Mark[] => {
	const best = marks.map(() => ({ length: 1, before: -1 }));
	for (const [i, { n }] of marks.entries()) {
		for (let j = Math.max(0, i - 60); j < i; j++) {
			const step = n - marks[j].n;
			const goesOn = step === 1 || step === 2 || (n === 1 && marks[j].n >= 3);
			if (goesOn && best[j].length >= best[i].length) {
				best[i] = { length: best[j].length + 1, before: j };
			}
		}
	}
	let last = best.reduce(
		(top, { length }, i) => (length >= best[top]?.length ? i : top),
		0,
	);
	const run: Mark[] = [];
	while (last >= 0 && marks[last]) {
		run.unshift(marks[last]);
		last = best[last].before;
	}
	const single = run.filter((mark, i) => i > 0 && mark.n - run[i - 1].n === 1);
	return single.length >= (run.length - 1) * 0.7 ? run : [];
};

/** "Chapter 167" and "16.1" can stand in one line without a space between. */
const lineOf = (block: BlockPayload) =>
	block.inlines && block.inlines.length > 1 && block.inlines.length < 9
		? block.inlines.reduce((line, { text = "" }) => {
				const areGlued = /\d$/.test(line) && /^[\p{L}\d]/u.test(text);
				return line + (areGlued ? " " : "") + text;
			}, "")
		: blockToText(block);

/** found: what is known from elsewhere, such as links on a contents page. */
export const findParts = (
	blocks: BlockPayload[],
	found: Part[][] = [],
): Part[] => {
	const texts = blocks.map((block) =>
		lineOf(block).replace(/\s+/g, " ").trim(),
	);
	// How much text there is before each block.
	const before = [0];
	for (const text of texts) {
		before.push(before[before.length - 1] + text.length);
	}
	const total = before[blocks.length];
	if (total < LONG) {
		return [];
	}
	const lengthOf = (from: number, to = blocks.length) =>
		before[to] - before[from];

	const byStyle = new Map<string, Mark[]>();
	const named: Part[] = [];
	const byLevel = new Map<number, Part[]>();
	for (const [at, block] of blocks.entries()) {
		const text = texts[at];
		if (!text) {
			continue;
		}
		if (block.kind !== "list_item" && NAMED.test(text)) {
			named.push({ title: text, from: at });
			continue;
		}
		const mark = markOf(block, text);
		if (mark) {
			const marks = byStyle.get(mark.style) ?? [];
			marks.push({ ...mark, at });
			byStyle.set(mark.style, marks);
		}
		if (block.kind === "heading" && /\p{L}/u.test(text)) {
			const level = byLevel.get(block.level ?? 0) ?? [];
			level.push({ title: cut(text), from: at });
			byLevel.set(block.level ?? 0, level);
		}
	}
	const isApart = (from: number, next?: number) => lengthOf(from, next) > APART;
	const last: Part[][] = [];
	const counted = [...byStyle.entries()].map(([style, marks]): Part[] => {
		const run = countingUp(
			marks.filter(({ at }, i) => isApart(at, marks[i + 1]?.at)),
		);
		const mean = total / (run.length + 1);
		const areNumbers = style.startsWith("alone");
		if (
			run.length < FEWEST ||
			(areNumbers &&
				(total < LONG_FOR_NUMBERS ||
					(mean < SHORTEST_NUMBERED && run[0].n > 2)))
		) {
			return [];
		}
		const parts = [
			...run.map(({ at, title }) => ({
				title: withName(blocks, texts, at, title),
				from: at,
			})),
			...named.filter(({ from }, i) => isApart(from, named[i + 1]?.from)),
		].sort((a, b) => a.from - b.from);
		if (areNumbers && beginsAnew(run)) {
			last.push(parts);
			return [];
		}
		return parts;
	});
	// Headings without numbers can name the scenes of a chapter, too.
	const headings = [...byLevel.values()].filter(
		(parts) =>
			(total >= LONG_FOR_NUMBERS ||
				parts.every(({ title }) => /^[\dIVXL]+\. /.test(title))) &&
			total / (parts.length + 1) >= SHORTEST_NUMBERED,
	);

	let chosen: Part[] = [];
	let longest = total * 0.7;
	for (const parts of [...found, ...counted, ...headings, ...last]) {
		if (last.includes(parts) && chosen.length > 0) {
			break;
		}
		const usable = joined(parts, lengthOf);
		if (usable.length < FEWEST || total / (usable.length + 1) < SHORTEST_MEAN) {
			continue;
		}
		const most = Math.max(
			usable[0].from > 0 ? lengthOf(0, usable[0].from) : 0,
			...usable.map(({ from }, i) => lengthOf(from, usable[i + 1]?.from)),
		);
		// The first of them, unless another cuts it clearly finer.
		if (most < longest * (chosen.length > 0 ? 0.8 : 1)) {
			chosen = usable;
			longest = most;
		}
	}
	return chosen;
};

/** "Part Two" right above "Chapter 9" begins that chapter. */
const joined = (
	parts: Part[],
	lengthOf: (from: number, to?: number) => number,
): Part[] => {
	const kept: Part[] = [];
	for (const part of parts) {
		const above = kept.at(-1);
		if (above && part.from <= above.from) {
			continue;
		}
		if (above && lengthOf(above.from, part.from) < APART) {
			above.title = part.title;
		} else {
			kept.push({ ...part });
		}
	}
	// Nor is a line or two above the first one a chapter.
	if (kept[0] && lengthOf(0, kept[0].from) < APART) {
		kept[0].from = 0;
	}
	return kept;
};

/** With the name on the line below: "Chapter 13" and "Failure to Bloom". */
const withName = (
	blocks: BlockPayload[],
	texts: string[],
	at: number,
	title: string,
) => {
	let next = at + 1;
	while (next < texts.length - 1 && !texts[next]) {
		next++;
	}
	const [block, name] = [blocks[next], texts[next] ?? ""];
	const isName =
		block !== undefined &&
		name.length < 60 &&
		!/[.!?…,;:"”’]$/.test(name) &&
		/\p{L}/u.test(name) &&
		(block.kind === "heading" ||
			block.align !== undefined ||
			name === name.toUpperCase());
	// Not when it has one already, nor when the text begins on the same line.
	return isName &&
		texts[at].length <= LONGEST_LINE &&
		!/\p{L}.*[:.–—-]\s*\p{L}/u.test(title)
		? `${title.replace(/[.:]$/, "")}: ${name}`
		: title;
};
