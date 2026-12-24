import { useRef, useState } from "react";
import { useDismissable } from "../hooks/useDismissable";
import { type LibrarySort, type LibraryView, SORTS } from "../lib/shelves";
import { Icon } from "./Icon";

type LibraryToolbarProps = {
	title: string;
	query: string;
	onQueryChange: (query: string) => void;
	sort: LibrarySort;
	onSortChange: (sort: LibrarySort) => void;
	view: LibraryView;
	onViewChange: (view: LibraryView) => void;
	isSelecting: boolean;
	onToggleSelecting: () => void;
};

const VIEWS = [
	{ key: "covers", label: "Covers", icon: "grid" },
	{ key: "list", label: "List", icon: "list" },
] as const;

// Presentational only: all state of consequence lives in LibraryView.
export function LibraryToolbar({
	title,
	query,
	onQueryChange,
	sort,
	onSortChange,
	view,
	onViewChange,
	isSelecting,
	onToggleSelecting,
}: LibraryToolbarProps) {
	const [isSortOpen, setIsSortOpen] = useState(false);
	const sortRef = useRef<HTMLDivElement>(null);
	useDismissable(sortRef, isSortOpen, () => setIsSortOpen(false));

	return (
		<div className="library-toolbar">
			<h2>{title}</h2>
			<label className="library-search">
				<Icon name="search" size={16} />
				<input
					type="search"
					aria-label="Find a book"
					placeholder="Find a book"
					value={query}
					onChange={(event) => onQueryChange(event.target.value)}
				/>
			</label>
			<button type="button" className="tool" onClick={onToggleSelecting}>
				{isSelecting ? "Done" : "Select"}
			</button>
			<div className="relative" ref={sortRef}>
				<button
					type="button"
					className="tool"
					aria-expanded={isSortOpen}
					onClick={() => setIsSortOpen((open) => !open)}
				>
					<span className="sr-only">Sort by: </span>
					{SORTS[sort]}
					<Icon name="chevron-down" size={15} />
				</button>
				{isSortOpen ? (
					<div className="menu library-sort-menu">
						{(Object.keys(SORTS) as LibrarySort[]).map((key) => (
							<button
								key={key}
								type="button"
								className="menu-item is-checkable"
								onClick={() => {
									setIsSortOpen(false);
									onSortChange(key);
								}}
							>
								<span className="menu-check">
									{sort === key ? <Icon name="check" size={12} /> : null}
								</span>
								{SORTS[key]}
							</button>
						))}
					</div>
				) : null}
			</div>
			<fieldset className="segmented">
				<legend className="sr-only">Show as</legend>
				{VIEWS.map(({ key, label, icon }) => (
					<button
						key={key}
						type="button"
						aria-pressed={view === key}
						title={label}
						onClick={() => onViewChange(key)}
					>
						<Icon name={icon} size={16} />
						<span className="sr-only">{label}</span>
					</button>
				))}
			</fieldset>
		</div>
	);
}
