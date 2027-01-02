import { useState } from "react";
import type { Edition, Release } from "../lib/catalog";
import { Cover } from "./BookCard";

const art = import.meta.glob<string>("../../catalog/covers/*.jpg", {
	query: "?url",
	import: "default",
	eager: true,
});
export function CatalogCover({ book }: { book: Edition | Release }) {
	const [key, title] = Array.isArray(book) ? book : [book.cover, book.title];
	const src = art[`../../catalog/covers/${key}.jpg`];
	const [failed, setFailed] = useState<string>();
	if (src && failed !== src)
		return (
			<div className="book-cover catalog-art">
				<img src={src} alt="" loading="lazy" onError={() => setFailed(src)} />
			</div>
		);
	const id = typeof key === "number" ? key : title.length;
	const design = (id + Math.floor(id / 10)) % 5;
	return (
		<Cover title={title.split(/[:;] /)[0]}>
			<svg viewBox="0 0 160 108" aria-hidden="true" className="catalog-print">
				{design === 2 || design === 1 ? (
					<g
						transform="translate(80 53)"
						stroke="currentColor"
						fill="none"
						strokeWidth="1.25"
					>
						<circle r="43" />
						<circle r="39" />
						{Array.from({ length: 12 }, (_, i) => {
							const angle = i * 30;
							return design === 2 ? (
								<ellipse
									key={angle}
									rx="8"
									ry="19"
									cy="-17"
									transform={`rotate(${angle})`}
								/>
							) : (
								<path
									key={angle}
									d="M-6 0L0 -39L6 0Z"
									transform={`rotate(${angle})`}
								/>
							);
						})}
						<circle r="6" fill="currentColor" />
					</g>
				) : design === 4 ? (
					<g fill="currentColor">
						<path d="M108 72A39 39 0 1 1 76 14A34 34 0 0 0 108 72Z" />
						{[
							[93, 25],
							[121, 51],
							[33, 31],
							[80, 63],
							[129, 16],
							[111, 87],
							[24, 77],
						].map(([x, y]) => (
							<path
								key={x}
								d="M0 -9Q1 0 6 0Q0 0 0 9Q-1 0 -6 0Q0 0 0 -9"
								transform={`translate(${x} ${y})`}
							/>
						))}
					</g>
				) : (
					<>
						<circle cx={id % 2 ? 106 : 53} cy="44" r="26" fill="currentColor" />
						{Array.from({ length: 14 }, (_, i) => {
							const height = 49 + i * 4;
							const ridge = ((id % 13) - 6) * 5;
							return (
								<path
									key={height}
									d={`M0 ${height} q40 ${ridge + i} 80 0 t80 0`}
									fill="none"
									stroke="currentColor"
									strokeWidth="1.3"
								/>
							);
						})}
					</>
				)}
			</svg>
		</Cover>
	);
}
