import { useEffect, useState } from "react";
import type { BlockPayload, InlinePayload } from "../lib/blockText";
import { db } from "../lib/db";
import { type ImageSize, imageSize } from "../lib/imageSize";

export type ChapterImage = { url: string; size?: ImageSize };

const NO_IMAGES: Record<string, ChapterImage> = {};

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

/**
 * The pictures of a chapter, by their path in the book. With their size, so that
 * each has its room before it is loaded and no text moves when it is.
 */
export const useChapterImages = (
	bookId: string,
	blocks: BlockPayload[] | null,
) => {
	const [images, setImages] = useState(NO_IMAGES);
	useEffect(() => {
		let isGone = false;
		const created: string[] = [];
		const sources = sourcesOf(blocks ?? []);
		if (sources.length === 0) {
			setImages(NO_IMAGES);
			return;
		}
		void db.images
			.bulkGet(sources.map((href): [string, string] => [bookId, href]))
			.then(async (rows) => {
				const sizes = await Promise.all(
					rows.map((row) => row && imageSize(row.blob)),
				);
				if (isGone) {
					return;
				}
				const next: Record<string, ChapterImage> = {};
				rows.forEach((row, i) => {
					if (row) {
						const url = URL.createObjectURL(row.blob);
						created.push(url);
						next[sources[i]] = { url, size: sizes[i] };
					}
				});
				setImages(next);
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
	return images;
};
