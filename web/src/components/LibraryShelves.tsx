import type { LocalCollection } from "../lib/db";
import { collectionShelf, type Shelf } from "../lib/shelves";
import { STATUS_OPTIONS } from "../lib/status";
import { Icon, type IconName } from "./Icon";

const SHELF_ICONS: Record<string, IconName> = {
	reading: "book-open",
	want: "bookmark",
	finished: "check",
	abandoned: "minus-circle",
};

type LibraryShelvesProps = {
	// null while searching, which looks through every shelf.
	shelf: Shelf | null;
	onShelfChange: (shelf: Shelf) => void;
	// undefined until the books are known.
	counts: Map<Shelf, number> | undefined;
	collections: LocalCollection[];
	onEditCollections: () => void;
};

export const LibraryShelves = ({
	shelf,
	onShelfChange,
	counts,
	collections,
	onEditCollections,
}: LibraryShelvesProps) => {
	const button = (key: Shelf, name: string, icon: IconName) => (
		<button
			key={key}
			type="button"
			aria-pressed={shelf === key}
			onClick={() => onShelfChange(key)}
		>
			<Icon name={icon} size={17} />
			<span className="truncate">{name}</span>
			<span className="shelf-count">
				{counts ? (counts.get(key) ?? 0).toLocaleString() : ""}
			</span>
		</button>
	);
	return (
		<nav className="library-shelves" aria-label="Shelves">
			{button("all", "All books", "books")}
			{STATUS_OPTIONS.map(({ key, label }) =>
				button(key, label, SHELF_ICONS[key]),
			)}
			{button("device", "On this device", "download")}
			<h3>Collections</h3>
			{collections.map((collection) =>
				button(
					collectionShelf(collection.clientKey),
					collection.name,
					"folder",
				),
			)}
			<button type="button" onClick={onEditCollections}>
				<Icon name={collections.length ? "pencil" : "plus"} size={16} />
				{collections.length ? "Edit collections" : "New collection"}
			</button>
		</nav>
	);
};
