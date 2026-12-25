import { useEffect, useState } from "react";
import type { BlockPayload, InlinePayload } from "../lib/blockText";
import { db } from "../lib/db";

const sourcesOf = (blocks: BlockPayload[]) => {
	const inlines = blocks.flatMap((block): InlinePayload[] => [
		...(block.inlines ?? []),
		...(block.figure?.images ?? []),
		...(block.figure?.caption ?? []),
		...(block.table?.rows.flatMap((row) =>
			row.cells.flatMap((cell) => cell.inlines),
		) ?? []),
	]);
	return [
		...new Set(
			inlines.flatMap((inline) =>
				inline.kind === "image" && inline.src ? [inline.src] : [],
			),
		),
	];
};

/** Addresses for the pictures of a chapter, by their path in the book. */
export const useChapterImages = (
	bookId: string,
	blocks: BlockPayload[] | null,
) => {
	const [urls, setUrls] = useState<Record<string, string>>({});
	useEffect(() => {
		let isGone = false;
		const created: string[] = [];
		const sources = sourcesOf(blocks ?? []);
		if (sources.length === 0) {
			setUrls({});
			return;
		}
		void db.images
			.bulkGet(sources.map((href): [string, string] => [bookId, href]))
			.then((rows) => {
				if (isGone) {
					return;
				}
				const next: Record<string, string> = {};
				rows.forEach((row, i) => {
					if (row) {
						next[sources[i]] = URL.createObjectURL(row.blob);
						created.push(next[sources[i]]);
					}
				});
				setUrls(next);
			})
			// Without a database the chapter has no pictures.
			.catch(() => {});
		return () => {
			isGone = true;
			for (const url of created) {
				URL.revokeObjectURL(url);
			}
		};
	}, [blocks, bookId]);
	return urls;
};
