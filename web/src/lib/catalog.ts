import collections from "../../catalog/shelves.json";
// Positional fields keep the downloadable snapshot small. See catalog/build.py.
export type Edition = [
	id: number,
	title: string,
	author: string,
	languages: string[],
	shelves: string[],
	size: number,
	plain: 0 | 1,
	summary?: string,
];

export type CatalogSearch = {
	query: string;
	shelf: string;
	language: string;
	limit: number;
};

export type CatalogResults = {
	books: Edition[];
	groups: Record<number, Edition[]>;
	picks: Record<number, Edition>;
	hasMore: boolean;
	total: number;
	shelves: string[];
	languages: string[];
};

export const gutenbergId = (value: string) => {
	const match =
		/^(?:https?:\/\/(?:www\.)?gutenberg\.org\/(?:ebooks\/)?|#?)([1-9]\d{0,6})\/?(?:[?#].*)?$/i.exec(
			value.trim(),
		);
	return match ? Number(match[1]) : undefined;
};

export const fold = (value: string) =>
	value
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

export function catalogSearch(books: Edition[]) {
	const shelves = [...new Set(books.flatMap((book) => book[4]))].sort();
	const languages = [...new Set(books.flatMap((book) => book[3]))];
	const index = books.map(([, title, author]) => fold(`${title} ${author}`));

	const picks: Record<number, Edition> = {};
	const groups = new Map<string, Edition[]>();
	const wanted = new Set(collections.flatMap((group) => group.books));
	const featured: Record<number, Edition[]> = {};
	const editions = books.map((book) => {
		const [id, title, author, codes] = book;
		if (wanted.has(id)) picks[id] = book;
		const key = JSON.stringify([title.toLowerCase(), author, codes]);
		const group = groups.get(key) ?? [];
		group.push(book);
		groups.set(key, group);
		if (wanted.has(id)) featured[id] = group;
		return group;
	});
	return ({ query, shelf, language, limit }: CatalogSearch): CatalogResults => {
		const id = gutenbergId(query);
		const exact = id && !/^\d+$/.test(query.trim());
		const words = fold(query).split(" ").filter(Boolean);
		const matches: Edition[] = [];
		const visible: Record<number, Edition[]> = { ...featured };
		const seen = new Set<Edition[]>();
		let total = 0;
		const select = (i: number) => {
			const book = books[i];
			const group = editions[i];
			total++;
			if (seen.has(group)) return;
			seen.add(group);
			if (matches.length < limit) {
				matches.push(book);
				visible[book[0]] = group;
			}
		};
		if (id) {
			const i = books.findIndex((book) => book[0] === id);
			if (
				i !== -1 &&
				(exact ||
					((!shelf || books[i][4].includes(shelf)) &&
						(!language || books[i][3].includes(language))))
			)
				select(i);
		}
		if (!exact)
			for (const [i, book] of books.entries()) {
				if (
					book[0] === id ||
					(shelf && !book[4].includes(shelf)) ||
					(language && !book[3].includes(language)) ||
					!words.every((word) => index[i].includes(word))
				)
					continue;
				select(i);
			}
		return {
			books: matches,
			total,
			shelves,
			languages,
			groups: visible,
			picks,
			hasMore: seen.size > limit,
		};
	};
}

export type Release = typeof import("../../catalog/releases.json")[number];
const names = new Intl.DisplayNames(["en"], { type: "language" });
export function languageName(code: string) {
	try {
		return names.of(code) ?? code;
	} catch {
		return code;
	}
}
