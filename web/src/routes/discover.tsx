import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import releases from "../../catalog/releases.json";
import collections from "../../catalog/shelves.json";
import { CatalogCover } from "../components/CatalogCover";
import { CatalogDetails } from "../components/CatalogDetails";
import { Icon } from "../components/Icon";
import { RequireAuth } from "../components/RequireAuth";
import { useCatalogImports } from "../hooks/useCatalogImports";
import {
	type CatalogResults,
	type CatalogSearch,
	type Edition,
	fold,
	gutenbergId,
	languageName,
	type Release,
} from "../lib/catalog";

export const Route = createFileRoute("/discover")({
	component: Discover,
});

function Discover() {
	return (
		<RequireAuth>
			<Catalog />
		</RequireAuth>
	);
}

const initial: CatalogSearch = {
	query: "",
	language: "",
	shelf: "",
	limit: 24,
};
function useCatalog(search: CatalogSearch) {
	const [results, setResults] = useState<CatalogResults | null>();
	const worker = useRef<Worker | null>(null);
	useEffect(
		() => () => {
			worker.current?.terminate();
			worker.current = null;
		},
		[],
	);
	const run = useCallback((request: CatalogSearch) => {
		if (!worker.current) {
			try {
				const current = new Worker(
					new URL("../lib/catalog.worker.ts", import.meta.url),
					{ type: "module" },
				);
				worker.current = current;
				current.onmessage = (event: MessageEvent<CatalogResults | null>) =>
					setResults(event.data);
				current.onerror = () => setResults(null);
			} catch {
				setResults(null);
				return;
			}
		}
		worker.current.postMessage(request);
	}, []);
	useEffect(() => {
		const timer = setTimeout(() => run(search), 80);
		return () => clearTimeout(timer);
	}, [run, search]);
	return {
		results,
		retry: () => {
			worker.current?.terminate();
			worker.current = null;
			setResults(undefined);
			run(search);
		},
	};
}

type Book = Edition | Release;
const features = [
	{
		id: 1342,
		pitch:
			"A disastrous first impression, a letter, and two people with a great deal to unlearn.",
	},
	{
		id: 345,
		pitch:
			"Letters, diaries and a ship’s log piece together the arrival of a most unwelcome visitor.",
	},
	{
		id: 35,
		pitch: "A dinner guest arrives dishevelled, hungry and 800,000 years late.",
	},
];

function Featured({
	picks,
	select,
}: {
	picks: Record<number, Edition>;
	select: (book: Edition) => void;
}) {
	const [index, setIndex] = useState(0);
	const { id, pitch } = features[index];
	const book = picks[id];
	if (!book) return null;
	return (
		<section className="catalog-feature">
			<button
				type="button"
				className="catalog-pick"
				onClick={() => select(book)}
			>
				<CatalogCover book={book} />
				<div>
					<span className="catalog-kicker">
						Featured read · {index + 1}/{features.length}
					</span>
					<h2>{book[1]}</h2>
					<span>{book[2]}</span>
					<p>{pitch}</p>
					<strong>
						View book <Icon name="arrow-right" size={17} />
					</strong>
				</div>
			</button>
			<div className="catalog-arrows">
				<button
					type="button"
					className="icon-btn"
					aria-label="Previous featured book"
					onClick={() =>
						setIndex((index + features.length - 1) % features.length)
					}
				>
					<Icon name="chevron-left" size={21} />
				</button>
				<button
					type="button"
					className="icon-btn"
					aria-label="Next featured book"
					onClick={() => setIndex((index + 1) % features.length)}
				>
					<Icon name="chevron-right" size={21} />
				</button>
			</div>
		</section>
	);
}

function Filter({
	title,
	value,
	options,
	disabled,
	update,
}: {
	title: string;
	value: string;
	options: string[][];
	disabled: boolean;
	update: (value: string) => void;
}) {
	const label = options.find(([code]) => code === value)?.[1] ?? options[0][1];
	return (
		<label className="catalog-filter">
			<span aria-hidden="true">{label}</span>
			<Icon name="chevron-down" size={16} />
			<select
				aria-label={title}
				disabled={disabled}
				value={value}
				onChange={(event) => update(event.target.value)}
			>
				{options.map(([code, name]) => (
					<option key={code} value={code}>
						{name}
					</option>
				))}
			</select>
		</label>
	);
}

function Catalog() {
	const [search, setSearch] = useState(initial);
	const [selected, setSelected] = useState<{ book: Book; group: Edition[] }>();
	const [section, setSection] = useState(0);
	const { results, retry } = useCatalog(search);
	const imports = useCatalogImports();
	const update = (patch: Partial<CatalogSearch>) =>
		setSearch({ ...search, limit: initial.limit, ...patch });
	const filtered = Boolean(
		search.query.trim() || search.shelf || search.language,
	);
	const exact = Boolean(
		gutenbergId(search.query) && !/^\d+$/.test(search.query.trim()),
	);
	const languages = useMemo(
		() =>
			(results?.languages ?? [])
				.map((code) => [code, languageName(code)])
				.sort((a, b) => a[1].localeCompare(b[1])),
		[results?.languages],
	);
	const standard =
		search.shelf || (search.language && search.language !== "en")
			? []
			: releases.filter((book) =>
					fold(search.query)
						.split(" ")
						.every((word) =>
							fold(`${book.title} ${book.author}`).includes(word),
						),
				);
	const select = (book: Book) => {
		const group = Array.isArray(book)
			? (results?.groups[book[0]] ?? [book])
			: [];
		const preferred =
			exact || gutenbergId(search.query)
				? book
				: (group.find(([id]) => imports.bookId(id)) ?? book);
		setSelected({ book: preferred, group });
	};
	const card = (book: Book) => {
		const gutenberg = Array.isArray(book);
		const [key, title, author] = gutenberg
			? book
			: [book.cover, book.title, book.author];
		const group = gutenberg ? (results?.groups[book[0]] ?? [book]) : [];
		const owned = group.find(([id]) => imports.bookId(id));
		const item = gutenberg ? imports.itemFor(book[0]) : null;
		return (
			<button
				type="button"
				key={key}
				className="book-card"
				title={title}
				onClick={() => select(book)}
			>
				<CatalogCover book={book} />
				<div className="book-title">
					{title.replace(/ : \[([^\]]+)\]$/, "")}
				</div>
				<div className="book-author">
					{author.replace(/ \([^()]*\)/g, "") || author || "Unknown author"}
				</div>
				{!gutenberg && (
					<div className="catalog-language">
						External download <Icon name="external-link" size={12} />
					</div>
				)}
				{gutenberg && (
					<div className="catalog-language">
						{book[3].map(languageName).join(", ")}
						{group.length > 1 && ` · ${group.length} editions`}
					</div>
				)}
				{owned ? (
					<strong className="catalog-owned">In your library</strong>
				) : item?.status === "importing" || item?.status === "waiting" ? (
					<span role="status">Adding…</span>
				) : null}
			</button>
		);
	};
	const standardShelf = standard.length > 0 && (
		<section className="catalog-section">
			<div className="catalog-heading">
				<h2>
					{filtered ? "Standard Ebooks matches" : "New from Standard Ebooks"}
				</h2>
				<a
					href="https://standardebooks.org/ebooks"
					target="_blank"
					rel="noreferrer"
				>
					Visit site <Icon name="external-link" size={13} />
				</a>
			</div>
			<div className="catalog-strip">{standard.map(card)}</div>
		</section>
	);
	return (
		<main className="discover page-width">
			<div className="catalog-tools">
				<h1>Discover</h1>
				<label className="catalog-search">
					<Icon name="search" size={20} />
					<input
						type="search"
						aria-label="Search books"
						placeholder="Title, author or Gutenberg link"
						maxLength={250}
						value={search.query}
						onChange={(event) => update({ query: event.target.value })}
					/>
				</label>
				<Filter
					title="Subject"
					value={search.shelf}
					disabled={exact}
					options={[
						["", "All subjects"],
						...(results?.shelves ?? []).map((name) => [name, name]),
					]}
					update={(shelf) => update({ shelf })}
				/>
				<Filter
					title="Language"
					value={search.language}
					disabled={exact}
					options={[["", "All languages"], ...languages]}
					update={(language) => update({ language })}
				/>
			</div>
			{results === undefined ? (
				<p role="status">Opening the catalog…</p>
			) : !results ? (
				<div role="alert">
					Couldn't load the catalog.{" "}
					<button type="button" className="scene-link" onClick={retry}>
						Try again
					</button>
				</div>
			) : (
				<>
					{!filtered && (
						<>
							<Featured picks={results.picks} select={select} />
							<section className="catalog-section">
								<div className="catalog-heading">
									<h2>Explore a shelf</h2>
									<a className="catalog-skip" href="#popular">
										Popular books ↓
									</a>
								</div>
								<div className="catalog-chips">
									{collections.map(({ title }, i) => (
										<button
											type="button"
											key={title}
											aria-pressed={section === i}
											onClick={() => setSection(i)}
										>
											{title}
										</button>
									))}
								</div>
								<div className="catalog-strip" key={section}>
									{collections[section].books
										.map((id) => results.picks[id])
										.filter(Boolean)
										.map(card)}
								</div>
							</section>
						</>
					)}
					{standardShelf}
					<section id="popular" className="catalog-section">
						<div className="catalog-heading">
							<h2>{filtered ? "Results" : "Popular books"}</h2>
							<span role="status" className="text-muted-2">
								{results.total.toLocaleString()}{" "}
								{results.total === 1 ? "edition" : "editions"} on Project
								Gutenberg
							</span>
							{filtered && (
								<button
									className="scene-link"
									type="button"
									onClick={() => setSearch(initial)}
								>
									Clear all
								</button>
							)}
						</div>
						{!results.total && !standard.length && (
							<p>
								{/^https?:/i.test(search.query.trim())
									? "Use a Project Gutenberg book link, such as https://www.gutenberg.org/ebooks/1342. Only editions in this catalog can be added here."
									: "No books found. Try another title or author, or clear the filters."}
							</p>
						)}
						<div className="book-grid">{results.books.map(card)}</div>
						{results.hasMore && (
							<button
								type="button"
								className="pill is-small mx-auto mt-10 flex"
								onClick={() => update({ limit: search.limit + initial.limit })}
							>
								Show more
							</button>
						)}
					</section>
				</>
			)}
			<p className="mt-12 text-muted">
				Already have an EPUB? <Link to="/import">Add books</Link>
			</p>
			{selected && (
				<CatalogDetails
					book={selected.book}
					group={selected.group}
					imports={imports}
					close={() => setSelected(undefined)}
				/>
			)}
		</main>
	);
}
