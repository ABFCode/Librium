// The pages of the open book: the shape they lie in and the type on them.

/** What is printed on two facing pages. */
export type Spread = {
	/** At the top of the left page. */
	title: string;
	chapter: string;
	/** The page with the chapter's heading, if either has it. */
	starts: "left" | "right" | null;
	/** Only the end of it, unless the chapter starts here and runs on. */
	left: string[];
	right: string[];
};

const HALF_WIDTH = 1.45;
const LEAF_STEPS = 12;

/** How high the pages stand at x. The same sum is in book.frag. */
export const pageHeight = (x: number, progress: number, thickness: number) => {
	const side = Math.abs(x);
	const stack = thickness * (x < 0 ? progress : 1 - progress) + 0.022;
	const rise = 1 - Math.exp(-((side / (0.1 + 0.13 * thickness)) ** 1.2));
	const lift = Math.min(1, Math.max(0, (side - 1.05) / 0.4));
	return (
		(0.26 * thickness + 0.01) * (1 - rise) +
		(stack +
			0.13 *
				thickness *
				Math.exp(-(((side - 0.42) / 0.3) ** 2)) *
				(0.35 + (stack / thickness) * 0.9) -
			0.05 * thickness * (side / HALF_WIDTH) ** 3 +
			0.012 * lift * lift * (3 - 2 * lift)) *
			rise
	);
};

const smooth = (t: number) => t * t * (3 - 2 * t);

/** The outline of a leaf on its way over, from the right page (0) to the left (1). */
export const leafShape = (
	turned: number,
	progress: number,
	thickness: number,
): Float32Array => {
	const height = (x: number) => pageHeight(x, progress, thickness);
	const angle = Math.PI * turned;
	const lift = Math.sin(angle);
	const free = smooth(Math.min(1, lift * 2.6));
	const outline = new Float32Array((LEAF_STEPS + 1) * 2);
	const spine = height(0) + 0.03;
	let x = 0;
	let y = spine;
	for (let i = 0; i <= LEAF_STEPS; i++) {
		const along = i / LEAF_STEPS;
		// Near either end it still lies along the pages below it.
		const flat = (turned < 0.5 ? 1 : -1) * along * HALF_WIDTH;
		const leafX = flat * (1 - free) + x * free;
		const below =
			Math.abs(leafX) < HALF_WIDTH
				? Math.max(height(leafX), height(leafX - 0.05), height(leafX + 0.05))
				: 0;
		outline[i * 2] = leafX;
		outline[i * 2 + 1] = Math.max(
			below + 0.008,
			(height(flat) + 0.006) * (1 - free) + y * free,
		);
		const bend =
			lift * (0.55 - 1.5 * along * (1 - 0.2 * turned)) * (1 - turned * 0.7);
		x += (Math.cos(angle + bend) * HALF_WIDTH) / LEAF_STEPS;
		y += (Math.sin(angle + bend) * HALF_WIDTH) / LEAF_STEPS;
	}
	outline[1] = spine - 0.03;
	return outline;
};

const PAGE_WIDTH = 1024;
const PAGE_HEIGHT = 1518;
const LINE = 42.5;
const TEXT_WIDTH = PAGE_WIDTH - 286;
const LEFT = 118;
const RIGHT = PAGE_WIDTH + 168;
const BOTTOM = PAGE_HEIGHT - 130;
const TYPE = '"Literata Variable", Georgia, serif';
const BODY = `29px ${TYPE}`;

/** Before the first page is set, so that it isn't set in another typeface. */
export const loadType = () => document.fonts.load(BODY);

// Written without spaces, so a line can break after any of them.
const WHOLE = "\u3000-\u30ff\u3400-\u9fff\uff00-\uffef";
const PIECES = new RegExp(`[${WHOLE}]|[^\\s${WHOLE}]+`, "g");
const IS_WHOLE = new RegExp(`^[${WHOLE}]$`);
export const piecesOf = (text: string): string[] => text.match(PIECES) ?? [];

let sheet: HTMLCanvasElement | null = null;

/** Sets two facing pages, the way a printed novel is set. Black on white. */
export const setSpread = ({ title, chapter, starts, left, right }: Spread) => {
	sheet ??= Object.assign(document.createElement("canvas"), {
		width: PAGE_WIDTH * 2,
		height: PAGE_HEIGHT,
	});
	const pen = sheet.getContext("2d");
	if (!pen) {
		return sheet;
	}
	pen.fillStyle = "#fff";
	pen.fillRect(0, 0, sheet.width, sheet.height);
	pen.fillStyle = "#000";

	const widthOf = (text: string) => pen.measureText(text).width;
	/** Takes the pieces that fit on one line off the front of the list. */
	const takeLine = (pieces: string[], room: number) => {
		const space = widthOf(" ");
		const line: { piece: string; x: number; width: number }[] = [];
		let end = 0;
		while (pieces.length > 0) {
			const isTight =
				line.length === 0 ||
				(IS_WHOLE.test(pieces[0]) &&
					IS_WHOLE.test(line[line.length - 1].piece));
			const x = end + (isTight ? 0 : space);
			const width = widthOf(pieces[0]);
			if (x + width > room && line.length > 0) {
				break;
			}
			line.push({ piece: pieces[0], x, width: Math.min(width, room) });
			end = x + width;
			pieces.shift();
		}
		return { line, end };
	};

	const heading = (
		text: string,
		middle: number,
		y: number,
		size: number,
		rows: number,
	) => {
		pen.font = `650 ${size}px ${TYPE}`;
		pen.textAlign = "center";
		const pieces = piecesOf(text);
		let lineY = y;
		for (let row = 0; row < rows && pieces.length > 0; row++) {
			const { line } = takeLine(pieces, TEXT_WIDTH);
			const words = line.reduce(
				(all, { piece, x }, i) =>
					i > 0 && x > line[i - 1].x + line[i - 1].width
						? `${all} ${piece}`
						: all + piece,
				"",
			);
			const isCut = row === rows - 1 && pieces.length > 0;
			pen.fillText(isCut ? `${words}…` : words, middle, lineY, TEXT_WIDTH);
			lineY += size * 1.3;
		}
		pen.textAlign = "left";
		return lineY - size * 1.3;
	};

	type Line = { piece: string; x: number; width: number }[];
	/** Breaks paragraphs into lines with both edges straight. */
	const linesOf = (paragraphs: string[], capitalWidth = 0): Line[] => {
		pen.font = BODY;
		const lines: Line[] = [];
		for (const [i, paragraph] of paragraphs.entries()) {
			const pieces = piecesOf(paragraph);
			let indent = i === 0 ? 0 : 38;
			while (pieces.length > 0) {
				// Three lines stand beside the capital.
				const start = lines.length < 3 && i === 0 ? capitalWidth : indent;
				const { line, end } = takeLine(pieces, TEXT_WIDTH - start);
				// The last line of a paragraph keeps its own length.
				const slack =
					pieces.length > 0 && line.length > 1
						? (TEXT_WIDTH - start - end) / (line.length - 1)
						: 0;
				lines.push(
					line.map((item, j) => ({ ...item, x: start + item.x + slack * j })),
				);
				indent = 0;
			}
		}
		return lines;
	};
	const roomFrom = (top: number) => Math.floor((BOTTOM - top) / LINE) + 1;
	const print = (lines: Line[], pageX: number, top: number) => {
		pen.font = BODY;
		for (const [i, line] of lines.slice(0, roomFrom(top)).entries()) {
			for (const { piece, x, width } of line) {
				pen.fillText(piece, pageX + x, top + i * LINE, width);
			}
		}
	};
	/** A page with the heading on it. Gives back the lines that don't fit. */
	const printStart = (paragraphs: string[], pageX: number) => {
		const middle = pageX + TEXT_WIDTH / 2;
		const under = heading(chapter, middle, 262, 56, 3) + 40;
		pen.fillRect(middle - 34, under, 68, 2.5);
		const top = under + 110;
		// The first letter of a chapter stands three lines tall.
		const [first = "", ...others] = paragraphs;
		const letter = first.match(/^\p{L}/u)?.[0];
		if (!letter || IS_WHOLE.test(letter)) {
			const lines = linesOf(paragraphs);
			print(lines, pageX, top);
			return lines.slice(roomFrom(top));
		}
		pen.font = `600 ${LINE * 3.05}px ${TYPE}`;
		pen.fillText(letter, pageX - 4, top + LINE * 1.98);
		const width = widthOf(letter) + 12;
		const lines = linesOf([first.slice(letter.length), ...others], width);
		print(lines, pageX, top);
		return lines.slice(roomFrom(top));
	};

	const TOP = 200;
	heading(title, LEFT + TEXT_WIDTH / 2, 104, 24, 1);
	if (starts === "left") {
		print(printStart(left, LEFT), RIGHT, TOP);
		return sheet;
	}
	print(linesOf(left).slice(-roomFrom(TOP)), LEFT, TOP);
	if (starts === "right") {
		printStart(right, RIGHT);
	} else {
		heading(chapter, RIGHT + TEXT_WIDTH / 2, 104, 24, 1);
		print(linesOf(right), RIGHT, TOP);
	}
	return sheet;
};
