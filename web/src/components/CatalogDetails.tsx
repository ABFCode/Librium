import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { useCatalogImports } from "../hooks/useCatalogImports";
import { type Edition, languageName, type Release } from "../lib/catalog";
import { readCatalog } from "../lib/catalogData";
import { useTrouble } from "../lib/connection";
import { formatStorage } from "../lib/quotaErrors";
import { CatalogCover } from "./CatalogCover";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

const parts = import.meta.glob<string>("../../catalog/details/*.bin", {
	query: "?url",
	import: "default",
	eager: true,
});
type Info = [
	summary: string,
	issued: string,
	translators: string[],
	subjects: string[],
];
type Imports = ReturnType<typeof useCatalogImports>;

function releaseMonth(date: string) {
	return new Date(date).toLocaleDateString("en-GB", {
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	});
}
function About({ book, multiple }: { book: Edition; multiple: boolean }) {
	const [id, , , languages, shelves, size, plain, preview] = book;
	const [info, setInfo] = useState<Info | null>();
	const [more, setMore] = useState(false);
	useEffect(() => {
		let current = true;
		const url =
			parts[`../../catalog/details/part-${Math.floor(id / 1000)}.bin`];
		readCatalog<Record<number, Info>>(url, "discover-details", 10)
			.then((data) => {
				if (current) setInfo(data[id] ?? null);
			})
			.catch(() => {
				if (current) setInfo(null);
			});
		return () => {
			current = false;
		};
	}, [id]);
	const [summary, issued, translators, subjects] = info ?? [
		preview,
		"",
		[],
		[],
	];
	const cut =
		summary && summary.length > 330 ? summary.lastIndexOf(" ", 330) : -1;
	return (
		<>
			<p className="text-muted text-sm">
				{languages.map(languageName).join(", ")} ·{" "}
				{multiple
					? "EPUB"
					: plain
						? "EPUB without interior images"
						: "EPUB 3 with images"}
				{` · ${formatStorage(size)}`}
				{translators.length > 0 && (
					<>
						<br />
						Translated by {translators.join(", ")}
					</>
				)}
			</p>
			<p className="text-sm">
				<a
					href={`https://www.gutenberg.org/ebooks/${id}`}
					target="_blank"
					rel="noreferrer"
				>
					Project Gutenberg #{id} <Icon name="external-link" size={13} />
				</a>
				{issued && (
					<span className="whitespace-nowrap">
						{" "}
						· Released {releaseMonth(issued)}
					</span>
				)}
			</p>
			{summary ? (
				<>
					<h3 className="catalog-kicker">Auto-generated summary</h3>
					<p className="catalog-summary">
						{cut > 0 && !more ? `${summary.slice(0, cut)}…` : summary}{" "}
						{cut > 0 && (
							<button
								className="scene-link"
								type="button"
								aria-expanded={more}
								onClick={() => setMore(!more)}
							>
								{more ? "Less" : "More"}
							</button>
						)}
					</p>
				</>
			) : info === undefined ? (
				<p role="status">Loading details…</p>
			) : null}
			<p className="text-sm text-muted">
				{(shelves.length ? shelves : subjects).join(" · ")}
			</p>
		</>
	);
}

function Actions({ book, imports }: { book: Edition; imports: Imports }) {
	const [id] = book;
	const navigate = useNavigate();
	const [read, setRead] = useState(false);
	const trouble = useTrouble();
	const item = imports.itemFor(id);
	const owned = imports.bookId(id);
	const busy = item?.status === "waiting" || item?.status === "importing";
	const error = item?.status === "failed" && !owned ? item.error : undefined;
	useEffect(() => {
		if (read && owned)
			void navigate({ to: "/reader/$bookId", params: { bookId: owned } });
	}, [read, owned, navigate]);
	return (
		<div className="catalog-actions">
			{owned ? (
				<>
					<Link
						className="pill"
						to="/reader/$bookId"
						params={{ bookId: owned }}
					>
						Open book
					</Link>
					<span className="text-sm text-muted" role="status">
						{item?.status === "failed"
							? "On this device. Cloud backup incomplete."
							: busy
								? "Ready to read. Backing up…"
								: (item?.warning ?? "In your library")}
					</span>
				</>
			) : (
				<>
					{error && (
						<p role="alert" className="text-[var(--danger)]">
							{error}
						</p>
					)}
					{busy || trouble || !imports.ready ? (
						<p role="status">
							{busy
								? "Adding to your library…"
								: trouble
									? "Connect to add books"
									: "Checking your library…"}
						</p>
					) : (
						<>
							<button
								type="button"
								className="pill"
								onClick={() => {
									setRead(true);
									imports.add(book);
								}}
							>
								Start reading
							</button>
							<button
								type="button"
								className="scene-link"
								onClick={() => {
									setRead(false);
									imports.add(book);
								}}
							>
								{error ? "Try again" : "Add to library"}
							</button>
						</>
					)}
				</>
			)}
		</div>
	);
}

export function CatalogDetails({
	book,
	group,
	imports,
	close,
}: {
	book: Edition | Release;
	group: Edition[];
	imports: Imports;
	close: () => void;
}) {
	const [selected, setSelected] = useState(book);
	const pg = Array.isArray(selected);
	const [, title, author] = pg
		? selected
		: [null, selected.title, selected.author];
	return (
		<Modal
			label={title}
			onClose={close}
			panelClassName="catalog-detail surface"
			backdropClassName="px-3"
		>
			<button
				type="button"
				className="icon-btn absolute right-3 top-3 z-10"
				aria-label="Close"
				onClick={close}
			>
				<Icon name="close" size={20} />
			</button>
			<div className="catalog-body">
				<div className="catalog-edition">
					<CatalogCover book={selected} />
					<div>
						<h2>{title}</h2>
						<p>{author}</p>
					</div>
				</div>
				{pg ? (
					<>
						{group.length > 1 && (
							<label className="catalog-switch">
								Edition
								<select
									aria-label="Edition"
									value={selected[0]}
									onChange={(event) =>
										setSelected(group[event.target.selectedIndex])
									}
								>
									{group.map(([id, , , , , , plain]) => (
										<option key={id} value={id}>
											#{id} · {plain ? "Text only" : "With images"}
											{imports.bookId(id) ? " ✓" : ""}
										</option>
									))}
								</select>
							</label>
						)}
						<About
							key={selected[0]}
							book={selected}
							multiple={group.length > 1}
						/>
						{!imports.bookId(selected[0]) && (
							<p className="text-sm text-muted">
								Listed as public domain in the US. Check local rights before
								downloading.
							</p>
						)}
					</>
				) : (
					<>
						<p className="text-sm text-muted">
							Standard Ebooks · Released {releaseMonth(selected.date)}
						</p>
						<p>{selected.summary}</p>
						<p className="text-sm text-muted">
							Download the EPUB on Standard Ebooks, then return here to import
							the file. Check local rights before downloading.
						</p>
					</>
				)}
			</div>
			{pg ? (
				<Actions key={selected[0]} book={selected} imports={imports} />
			) : (
				<div className="catalog-actions">
					<a
						href={selected.url}
						className="pill"
						target="_blank"
						rel="noreferrer"
					>
						Download from Standard Ebooks{" "}
						<Icon name="external-link" size={16} />
					</a>
					<Link to="/import">Import downloaded file</Link>
				</div>
			)}
		</Modal>
	);
}
