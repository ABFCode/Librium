import type { Block, StoredBook } from "./spineBook";

// Two things are worth reading from a book's own stylesheets. Its type and colours
// are the reader's to choose, but the room above a paragraph is often the only
// sign that a new scene begins, and some lines are meant to stand in the middle.

type Style = { top?: number; bottom?: number; align?: string };

// In lines of text, roughly.
const PER_UNIT: Record<string, number> = {
	em: 1,
	rem: 1,
	px: 1 / 16,
	pt: 1 / 12,
	"%": 0.2,
};
const lengthOf = (value: string | undefined): number | undefined => {
	const [, number, unit = "px"] =
		/^\s*(-?[\d.]+)(em|rem|px|pt|%)?/.exec(value ?? "") ?? [];
	return number === undefined ? undefined : Number(number) * PER_UNIT[unit];
};

const styleOf = (declarations: string): Style => {
	const value = (name: string) =>
		new RegExp(`(?:^|[;\\s])${name}\\s*:([^;!]+)`, "i").exec(declarations)?.[1];
	const [top, , bottom = top] = value("margin")?.trim().split(/\s+/) ?? [];
	const style: Style = {
		top: lengthOf(value("margin-top") ?? top),
		bottom: lengthOf(value("margin-bottom") ?? bottom),
		align: value("text-align")?.trim().toLowerCase(),
	};
	return Object.fromEntries(
		Object.entries(style).filter(([, set]) => set !== undefined),
	);
};

const MOST_CSS = 500_000;

/** What each class says. A rule for something inside a class is left out. */
const readClasses = (book: StoredBook) => {
	const classes = new Map<string, Style>();
	for (const name of book.fileNames()) {
		if (!/\.css$/i.test(name)) {
			continue;
		}
		const css = (book.source(name) ?? "")
			.replace(/url\(\s*["']?data:[^)]*\)?/gi, "")
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.slice(0, MOST_CSS);
		// Not with one pattern for a whole rule, which takes very long to find that
		// a broken file has none.
		for (const rule of css.split("}")) {
			const open = rule.lastIndexOf("{");
			if (open < 0) {
				continue;
			}
			const declarations = rule.slice(open + 1);
			const selectors = rule.slice(rule.lastIndexOf("{", open - 1) + 1, open);
			if (!/margin|text-align/i.test(declarations)) {
				continue;
			}
			const style = styleOf(declarations);
			for (const selector of selectors.split(",")) {
				const found = /^\s*[\w-]*\.([\w-]+)\s*$/.exec(selector)?.[1];
				if (found) {
					classes.set(found, { ...classes.get(found), ...style });
				}
			}
		}
	}
	return classes;
};

const hasWords = ({ kind, inlines }: Block) =>
	kind === "paragraph" &&
	Boolean(inlines?.some((inline) => inline.text?.trim()));

// This much more room than usual. A line that is not indented has a bit, too.
const EXTRA = 0.9;
// With more of them than this, it is how the book sets its paragraphs.
const MOST = 0.15;

export type Layout = { pause?: true; align?: "center" | "right" };

/** How a block stands on the page, given the one before it. */
export const bookLayout = (book: StoredBook) => {
	const classes = readClasses(book);
	const known = new Map<string, Style>();
	const plain: Style = {};
	const find = ({ attrs }: Block): Style => {
		if (!attrs?.class && !attrs?.style) {
			return plain;
		}
		const key = `${attrs?.class ?? ""}|${attrs?.style ?? ""}`;
		let style = known.get(key);
		if (!style) {
			style = Object.assign(
				{},
				...(attrs?.class ?? "").split(/\s+/).map((name) => classes.get(name)),
				styleOf(attrs?.style ?? ""),
			) as Style;
			known.set(key, style);
		}
		return style;
	};
	const room = (before: Block, block: Block) =>
		Math.max(find(before).bottom ?? 0, find(block).top ?? 0);

	const rooms: number[] = [];
	for (let page = 0; page < book.pageCount; page++) {
		const blocks = book.blocks(page);
		for (let i = 1; i < blocks.length; i++) {
			if (hasWords(blocks[i - 1]) && hasWords(blocks[i])) {
				rooms.push(room(blocks[i - 1], blocks[i]));
			}
		}
	}
	rooms.sort((a, b) => a - b);
	const wanted = (rooms[rooms.length >> 1] ?? 0) + EXTRA;
	const first = rooms.findIndex((size) => size >= wanted);
	const isRare = first > 0 && rooms.length - first < rooms.length * MOST;

	return (block: Block, before: Block | undefined): Layout => {
		if (!hasWords(block)) {
			return {};
		}
		const { align } = find(block);
		return {
			...(isRare && before && hasWords(before) && room(before, block) >= wanted
				? { pause: true }
				: {}),
			...(align === "center" || align === "right" ? { align } : {}),
		};
	};
};
