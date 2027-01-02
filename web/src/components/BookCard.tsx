import { Link } from "@tanstack/react-router";
import { memo, useRef, useState } from "react";
import { useDismissable } from "../hooks/useDismissable";
import { coverSeen, isCoverReady } from "../lib/covers";
import { formatAgo } from "../lib/formatAgo";
import { bookHue } from "../lib/shelves";
import { type ReadingStatus, STATUS_OPTIONS } from "../lib/status";
import { Icon } from "./Icon";

export type LibraryBook = {
	_id: string;
	title: string;
	author?: string | null;
	series?: string | null;
	seriesIndex?: string | null;
	sectionCount?: number;
	createdAt?: number;
	updatedAt?: number;
};

type BookItemProps = {
	bookId: string;
	title: string;
	author?: string | null;
	sectionCount?: number;
	coverUrl?: string;
	// From 0 to 1.
	progress: number;
	lastReadAt: number | null;
	isDownloaded: boolean;
	isDownloading: boolean;
	isSelecting: boolean;
	isSelected: boolean;
	isMenuOpen: boolean;
	// The user's explicit choice (null = automatic, derived from progress).
	explicitStatus: ReadingStatus | null;
	onSetStatus: (bookId: string, status: ReadingStatus | null) => void;
	onToggleSelect: (bookId: string) => void;
	// null closes any open menu; a bookId opens that book's menu.
	onMenuOpenChange: (bookId: string | null) => void;
	onDeviceDownload: (bookId: string) => void;
	onRemoveDownload: (bookId: string) => void;
	onSaveEpub: (bookId: string, title: string) => void;
	onDelete: (bookId: string) => void;
	onAddToCollection: (bookId: string) => void;
	onEditDetails: (bookId: string) => void;
	onViewHistory: (bookId: string) => void;
	onUpdate: (bookId: string) => void;
};

const CoverImage = ({ url }: { url: string }) => {
	// Asked once: a card is drawn again for many reasons, and none of them should
	// make its cover fade in again.
	const [isReady] = useState(() => isCoverReady(url));
	return (
		<img
			src={url}
			alt=""
			className={isReady ? "" : "is-new"}
			decoding={isReady ? "sync" : "async"}
			onLoad={() => coverSeen(url)}
		/>
	);
};

/** The cover, or a plain cloth one in the book's own colour until it is there. */
export const Cover = ({
	title,
	url,
	children,
}: {
	title: string;
	url?: string;
	children?: React.ReactNode;
}) => (
	<div
		className="book-cover"
		style={{ "--hue": bookHue(title) } as React.CSSProperties}
	>
		{url ? (
			<CoverImage key={url} url={url} />
		) : (
			<span className="book-cover-title" aria-hidden="true">
				{title}
			</span>
		)}
		{children}
	</div>
);

const DeviceMark = () => (
	<span className="device-dot" title="On this device">
		<Icon name="download" size={12} />
		<span className="sr-only">On this device</span>
	</span>
);

const SelectMark = ({ isSelected }: { isSelected: boolean }) => (
	<span
		className={`select-badge ${isSelected ? "is-selected" : ""}`}
		aria-hidden="true"
	>
		{isSelected ? <Icon name="check" size={14} /> : null}
	</span>
);

const BookMenu = ({
	bookId,
	title,
	isDownloaded,
	isDownloading,
	isMenuOpen,
	explicitStatus,
	onSetStatus,
	onMenuOpenChange,
	onDeviceDownload,
	onRemoveDownload,
	onSaveEpub,
	onDelete,
	onAddToCollection,
	onEditDetails,
	onViewHistory,
	onUpdate,
}: BookItemProps) => {
	const shellRef = useRef<HTMLDivElement>(null);
	// Only the open menu attaches the document listeners (open gates the hook).
	useDismissable(shellRef, isMenuOpen, () => onMenuOpenChange(null));
	const item = (
		label: string,
		action: () => void,
		{ isDisabled = false, isDanger = false } = {},
	) => (
		<button
			type="button"
			className={`menu-item ${isDanger ? "is-danger" : ""}`}
			disabled={isDisabled}
			onClick={() => {
				onMenuOpenChange(null);
				action();
			}}
		>
			{label}
		</button>
	);
	return (
		<div className="book-menu-shell" ref={shellRef}>
			{/* Click-to-open only. Hover-open + click-toggle raced: the pointer's
			    own hover opened the menu and the click closed it again. */}
			<button
				type="button"
				className="icon-btn"
				aria-expanded={isMenuOpen}
				onClick={() => onMenuOpenChange(isMenuOpen ? null : bookId)}
			>
				<span className="sr-only">Open menu</span>
				<Icon name="dots-vertical" />
			</button>
			{isMenuOpen ? (
				<div className="menu book-menu">
					{isDownloaded
						? item("Remove download", () => onRemoveDownload(bookId))
						: item(
								isDownloading ? "Downloading…" : "Download to this device",
								() => onDeviceDownload(bookId),
								{ isDisabled: isDownloading },
							)}
					<div className="menu-heading">Shelf</div>
					{STATUS_OPTIONS.map((option) => (
						<button
							type="button"
							key={option.key}
							className="menu-item is-checkable"
							onClick={() => {
								onMenuOpenChange(null);
								// Re-picking the current status clears it back to automatic.
								onSetStatus(
									bookId,
									explicitStatus === option.key ? null : option.key,
								);
							}}
						>
							<span className="menu-check">
								{explicitStatus === option.key ? (
									<Icon name="check" size={12} />
								) : null}
							</span>
							{option.label}
						</button>
					))}
					<div className="menu-heading">Book</div>
					{item("Reading history…", () => onViewHistory(bookId))}
					{item("Edit details…", () => onEditDetails(bookId))}
					{item("Update from file…", () => onUpdate(bookId))}
					{item("Add to collection…", () => onAddToCollection(bookId))}
					{item("Save EPUB", () => onSaveEpub(bookId, title))}
					{item("Delete book", () => onDelete(bookId), { isDanger: true })}
				</div>
			) : null}
		</div>
	);
};

const BookLink = ({
	bookId,
	isSelecting,
	onToggleSelect,
	...link
}: Pick<BookItemProps, "bookId" | "isSelecting" | "onToggleSelect"> & {
	className: string;
	title?: string;
	// The cover and the title lead to the same place: one is enough by keyboard.
	tabIndex?: number;
	"aria-hidden"?: boolean;
	children: React.ReactNode;
}) => (
	<Link
		to="/reader/$bookId"
		preload={isSelecting ? false : "intent"}
		params={{ bookId }}
		onClick={(event) => {
			if (isSelecting) {
				event.preventDefault();
				onToggleSelect(bookId);
			}
		}}
		{...link}
	/>
);

// Memoized so a selection toggle or menu open/close re-renders only the
// affected books, not the whole shelf. The props are all primitives plus
// stable (useCallback) handlers, so React.memo's shallow compare is exact.
export const BookCard = memo((props: BookItemProps) => {
	const {
		title,
		author,
		coverUrl,
		progress,
		isDownloaded,
		isSelecting,
		isSelected,
	} = props;
	return (
		<div className={`book-card ${isSelected ? "is-selected" : ""}`}>
			<BookLink {...pick(props)} className="block" tabIndex={-1} aria-hidden>
				<Cover title={title} url={coverUrl}>
					{progress > 0 && progress < 0.99 ? (
						<span className="book-progress">
							<span style={{ width: `${progress * 100}%` }} />
						</span>
					) : null}
					{isSelecting ? <SelectMark isSelected={isSelected} /> : null}
				</Cover>
			</BookLink>
			<div className="book-meta">
				<BookLink {...pick(props)} className="book-title" title={title}>
					{title}
				</BookLink>
				<div className="book-author">
					{isDownloaded ? <DeviceMark /> : null}
					{author ?? "Unknown author"}
				</div>
				{isSelecting ? null : <BookMenu {...props} />}
			</div>
		</div>
	);
});

export const BookRow = memo((props: BookItemProps) => {
	const {
		title,
		author,
		sectionCount,
		coverUrl,
		progress,
		lastReadAt,
		isDownloaded,
		isSelecting,
		isSelected,
	} = props;
	const total = sectionCount ?? 0;
	return (
		<tr className={`book-card ${isSelected ? "is-selected" : ""}`}>
			<td className="book-row-cover">
				<BookLink {...pick(props)} className="block" tabIndex={-1} aria-hidden>
					<Cover title={title} url={coverUrl}>
						{isSelecting ? <SelectMark isSelected={isSelected} /> : null}
					</Cover>
				</BookLink>
			</td>
			<td className="book-row-title">
				<BookLink {...pick(props)} className="book-title" title={title}>
					{title}
				</BookLink>
				<div className="book-author">
					{isDownloaded ? <DeviceMark /> : null}
					{author ?? "Unknown author"}
				</div>
			</td>
			<td className="book-row-progress">
				<span className="book-track">
					<span style={{ width: `${progress * 100}%` }} />
				</span>
				{Math.round(progress * 100)}%
			</td>
			<td className="book-row-extra">
				{total > 0 ? total.toLocaleString() : ""}
			</td>
			<td className="book-row-extra">
				{lastReadAt ? formatAgo(lastReadAt) : ""}
			</td>
			<td className="book-row-menu">
				{isSelecting ? null : <BookMenu {...props} />}
			</td>
		</tr>
	);
});

const pick = ({ bookId, isSelecting, onToggleSelect }: BookItemProps) => ({
	bookId,
	isSelecting,
	onToggleSelect,
});
