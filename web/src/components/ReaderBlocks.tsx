import type { CSSProperties, JSX, ReactNode } from "react";
import { Fragment, memo } from "react";
import type { ChapterImage } from "../hooks/useChapterImages";
import { type BlankLines, isOrnament } from "../lib/blankLines";
import {
	type BlockPayload,
	type InlinePayload,
	inlinesToText,
} from "../lib/blockText";

// The reader's parsed-block → JSX renderer, extracted from ReaderExperience so
// the (large, purely-presentational) rendering lives apart from the reader's
// state machine. Given a section's blocks it emits the chapter body; the only
// wiring it needs is the image object-URL map and an internal-link resolver.

type ReaderBlocksProps = {
	blocks: BlockPayload[];
	lines: BlankLines;
	// By their path in the book.
	images?: Record<string, ChapterImage>;
	// The first one to show, and the one to stop before.
	from: number;
	to: number;
	// Whether the chapter begins with them.
	isStart: boolean;
	/** A link within the book was followed. */
	onLink: (section: number, block: number) => void;
};

const isOutside = (href: string) => /^(https?|mailto|tel):/i.test(href);

// A picture no higher than this, among words, is one of them: a sign, or the
// first letter of a chapter.
const SMALL = 72;
const hasWords = (inlines: InlinePayload[]) =>
	inlines.some((inline) => inline.kind !== "image" && inline.text?.trim());

/** Long enough to stand beside a large first letter, and beginning with one. */
const isOpening = (block: BlockPayload) => {
	const text = inlinesToText(block.inlines);
	return text.length > 160 && /^\p{Script=Latin}/u.test(text);
};

// spine ≥0.7: styling is orthogonal to structure — combinable emph/strong/code
// flags on any inline (so <strong><em>x</em></strong> keeps both).
function wrapInlineStyles(inline: InlinePayload, node: ReactNode): ReactNode {
	let out = node;
	if (inline.code) {
		out = <code>{out}</code>;
	}
	if (inline.emph) {
		out = <em>{out}</em>;
	}
	if (inline.strong) {
		out = <strong>{out}</strong>;
	}
	if (inline.sup) {
		out = <sup>{out}</sup>;
	}
	if (inline.sub) {
		out = <sub>{out}</sub>;
	}
	return out;
}

// memo: every prop is referentially stable across the reader's chrome
// show/hide toggle (blocks/images are per-section state, sectionLinkIndex
// is memoized, the navigate callback is a setState) — without this, each
// chrome flip re-rendered the whole chapter's block tree for nothing.
export const ReaderBlocks = memo(function ReaderBlocks({
	blocks,
	lines,
	images,
	from,
	to,
	isStart,
	onLink,
}: ReaderBlocksProps) {
	const renderInlines = (inlines?: InlinePayload[], keyPrefix = "inline") => {
		if (!inlines || inlines.length === 0) {
			return null;
		}
		return inlines.map((inline, index) => {
			const key = `${keyPrefix}-${index}`;
			switch (inline.kind) {
				// "emphasis"/"strong"/"code" kinds only exist in blocks parsed by
				// spine <0.7 (still on disk until the book re-parses).
				case "emphasis":
					return <em key={key}>{inline.text}</em>;
				case "strong":
					return <strong key={key}>{inline.text}</strong>;
				case "link": {
					const { href = "", to: target } = inline;
					const words = wrapInlineStyles(inline, inline.text);
					if (!target && !isOutside(href)) {
						// It leads to a page the book doesn't have.
						return <Fragment key={key}>{words}</Fragment>;
					}
					return (
						<a
							key={key}
							href={href}
							className="reader-link"
							target={target ? undefined : "_blank"}
							rel={target ? undefined : "noreferrer"}
							onClick={(event) => {
								if (target) {
									event.preventDefault();
									onLink(...target);
								}
							}}
						>
							{words}
						</a>
					);
				}
				case "image": {
					const image = inline.src ? images?.[inline.src] : undefined;
					if (!image) {
						return null;
					}
					const { url, size } = image;
					const isInLine = size && size.height <= SMALL && hasWords(inlines);
					return (
						<img
							key={key}
							src={url}
							alt={inline.alt ?? ""}
							width={size?.width}
							height={size?.height}
							style={
								size
									? ({ "--ratio": size.width / size.height } as CSSProperties)
									: undefined
							}
							className={isInLine ? "reader-sign" : "reader-image"}
							loading="lazy"
						/>
					);
				}
				case "code":
					return <code key={key}>{inline.text}</code>;
				default:
					// "text" runs carry the style flags; plain text passes through.
					return (
						<Fragment key={key}>
							{wrapInlineStyles(inline, inline.text)}
						</Fragment>
					);
			}
		});
	};

	const nodes: JSX.Element[] = [];
	for (let i = from; i < to; i += 1) {
		const block = blocks[i];
		if (lines.blank.has(i)) {
			continue;
		}
		const isFirst = isStart && i === from;
		const pause = lines.hasPause(i) && !isFirst ? "has-pause" : "";
		if (block.kind === "list_item") {
			const ordered = Boolean(block.ordered);
			const items: BlockPayload[] = [block];
			const first = i;
			let j = i + 1;
			while (
				j < to &&
				!lines.blank.has(j) &&
				blocks[j].kind === "list_item" &&
				Boolean(blocks[j].ordered) === ordered
			) {
				items.push(blocks[j]);
				j += 1;
			}
			i = j - 1;
			const ListTag = ordered ? "ol" : "ul";
			nodes.push(
				<ListTag key={`list-${i}`} className="reader-list">
					{items.map((item, itemIndex) => (
						<li
							// biome-ignore lint/suspicious/noArrayIndexKey: chapter blocks are static per load and never reorder
							key={`list-item-${i}-${itemIndex}`}
							data-chunk-index={first + itemIndex}
						>
							{renderInlines(item.inlines, `li-${i}-${itemIndex}`)}
						</li>
					))}
				</ListTag>,
			);
			continue;
		}
		if (block.kind === "heading") {
			const level = Math.min(6, Math.max(1, block.level ?? 2));
			const Tag = `h${level}` as keyof JSX.IntrinsicElements;
			nodes.push(
				<Tag
					key={`heading-${i}`}
					data-chunk-index={i}
					className={`reader-heading ${pause}`}
				>
					{renderInlines(block.inlines, `heading-${i}`)}
				</Tag>,
			);
			continue;
		}
		if (block.kind === "blockquote") {
			nodes.push(
				<blockquote
					key={`quote-${i}`}
					data-chunk-index={i}
					className={`reader-quote ${pause}`}
				>
					{renderInlines(block.inlines, `quote-${i}`)}
				</blockquote>,
			);
			continue;
		}
		if (block.kind === "pre") {
			nodes.push(
				<pre key={`pre-${i}`} data-chunk-index={i} className="reader-pre">
					<code>{renderInlines(block.inlines, `pre-${i}`)}</code>
				</pre>,
			);
			continue;
		}
		if (block.kind === "hr") {
			nodes.push(
				<hr key={`hr-${i}`} data-chunk-index={i} className="reader-hr" />,
			);
			continue;
		}
		if (block.kind === "table" && block.table) {
			nodes.push(
				<div key={`table-${i}`} data-chunk-index={i} className="reader-table">
					<table>
						<tbody>
							{block.table.rows.map((row, rowIndex) => (
								<tr
									// biome-ignore lint/suspicious/noArrayIndexKey: chapter tables are static per load and never reorder
									key={`row-${i}-${rowIndex}`}
								>
									{row.cells.map((cell, cellIndex) =>
										cell.header ? (
											<th
												colSpan={cell.colspan}
												rowSpan={cell.rowspan}
												// biome-ignore lint/suspicious/noArrayIndexKey: chapter tables are static per load and never reorder
												key={`cell-${i}-${rowIndex}-${cellIndex}`}
											>
												{renderInlines(
													cell.inlines,
													`cell-${i}-${rowIndex}-${cellIndex}`,
												)}
											</th>
										) : (
											<td
												colSpan={cell.colspan}
												rowSpan={cell.rowspan}
												// biome-ignore lint/suspicious/noArrayIndexKey: chapter tables are static per load and never reorder
												key={`cell-${i}-${rowIndex}-${cellIndex}`}
											>
												{renderInlines(
													cell.inlines,
													`cell-${i}-${rowIndex}-${cellIndex}`,
												)}
											</td>
										),
									)}
								</tr>
							))}
						</tbody>
					</table>
				</div>,
			);
			continue;
		}
		if (block.kind === "figure" && block.figure) {
			nodes.push(
				<figure
					key={`figure-${i}`}
					data-chunk-index={i}
					className="reader-figure"
				>
					<div className="reader-figure-images">
						{block.figure.images.map((inline, idx) => (
							<div
								// biome-ignore lint/suspicious/noArrayIndexKey: figure images are static per load and never reorder
								key={`fig-${i}-${idx}`}
							>
								{renderInlines([inline], `fig-${i}-${idx}`)}
							</div>
						))}
					</div>
					{block.figure.caption.length > 0 ? (
						<figcaption className="reader-figure-caption">
							{renderInlines(block.figure.caption, `figcap-${i}`)}
						</figcaption>
					) : null}
				</figure>,
			);
			continue;
		}
		nodes.push(
			<p
				key={`para-${i}`}
				data-chunk-index={i}
				className={`reader-paragraph ${pause} ${
					isOrnament(block)
						? "is-ornament"
						: block.align
							? `is-${block.align}`
							: isFirst && isOpening(block)
								? "is-opening"
								: ""
				}`}
			>
				{renderInlines(block.inlines, `para-${i}`)}
			</p>,
		);
	}
	return <>{nodes}</>;
});
