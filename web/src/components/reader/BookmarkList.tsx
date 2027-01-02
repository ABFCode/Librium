import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { type BlockPayload, blockToText } from "../../lib/blockText";
import { db, type LocalBookmark } from "../../lib/db";
import type { Cleaner } from "../../lib/textRules";
import { Icon } from "../Icon";

type BookmarkListProps = {
	bookId: string;
	cleaner: Cleaner;
	// Undefined while they are looked up.
	bookmarks: LocalBookmark[] | undefined;
	titleOf: (section: number, block: number) => string | undefined;
	isBusy: boolean;
	onOpen: (bookmark: LocalBookmark) => void;
	/** Answers whether it worked. */
	onRename: (bookmark: LocalBookmark, label?: string) => Promise<boolean>;
	onRemove: (bookmark: LocalBookmark) => void;
};

/** The first words at each bookmark, by its key. */
const useFirstWords = (
	bookId: string,
	cleaner: Cleaner,
	bookmarks?: LocalBookmark[],
) =>
	useLiveQuery(async () => {
		const chapters = [...new Set(bookmarks?.map((b) => b.sectionIndex))];
		const rows = await db.sections.bulkGet(
			chapters.map((index): [string, number] => [bookId, index]),
		);
		const bySection = new Map(
			rows.map((row) => [row?.orderIndex, row?.blocks]),
		);
		return new Map(
			bookmarks?.map((bookmark) => {
				const blocks = bySection.get(bookmark.sectionIndex);
				const text = cleaner
					.blocks(
						(blocks ?? []).slice(
							bookmark.blockIndex,
							bookmark.blockIndex + 3,
						) as BlockPayload[],
					)
					.map((block) => blockToText(block).trim())
					.find(Boolean);
				return [bookmark.clientKey, text?.slice(0, 160)] as const;
			}),
		);
	}, [bookId, bookmarks, cleaner]);

export const BookmarkList = ({
	bookId,
	cleaner,
	bookmarks,
	titleOf,
	isBusy,
	onOpen,
	onRename,
	onRemove,
}: BookmarkListProps) => {
	const words = useFirstWords(bookId, cleaner, bookmarks);
	const [editing, setEditing] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (editing) {
			input.current?.focus();
		}
	}, [editing]);

	if (!bookmarks) {
		return null;
	}
	if (bookmarks.length === 0) {
		return (
			<p className="reader-note">
				No bookmarks yet. The ribbon at the top keeps the place you are at, with
				its first words.
			</p>
		);
	}
	return (
		<div className="reader-list-box reader-scroll">
			{bookmarks.map((bookmark) => {
				const { clientKey } = bookmark;
				const chapter =
					titleOf(bookmark.sectionIndex, bookmark.blockIndex) ??
					"Untitled chapter";
				const label = bookmark.label?.trim();
				if (editing === clientKey) {
					return (
						<form
							key={clientKey}
							className="reader-rename"
							onSubmit={async (event) => {
								event.preventDefault();
								const next = draft.trim() || undefined;
								if (next === label || (await onRename(bookmark, next))) {
									setEditing(null);
								}
							}}
						>
							<label htmlFor={`bookmark-${clientKey}`}>
								Name of this bookmark
							</label>
							<input
								ref={input}
								id={`bookmark-${clientKey}`}
								className="input"
								value={draft}
								onChange={(event) => setDraft(event.target.value)}
								maxLength={120}
							/>
							<div>
								<button
									type="button"
									className="btn btn-ghost"
									onClick={() => setEditing(null)}
								>
									Cancel
								</button>
								<button
									type="submit"
									className="btn btn-primary"
									disabled={isBusy}
								>
									Save
								</button>
							</div>
						</form>
					);
				}
				return (
					<div key={clientKey} className="reader-bookmark">
						<button
							type="button"
							className="reader-hit"
							onClick={() => onOpen(bookmark)}
						>
							{label ? <b>{label}</b> : null}
							<small>
								{chapter}
								{bookmark.isNear ? " · about there" : ""}
							</small>
							{words?.get(clientKey) ? <q>{words.get(clientKey)}</q> : null}
						</button>
						<button
							type="button"
							className="reader-icon"
							aria-label="Name this bookmark"
							disabled={isBusy}
							onClick={() => {
								setEditing(clientKey);
								setDraft(bookmark.label ?? "");
							}}
						>
							<Icon name="pencil" />
						</button>
						<button
							type="button"
							className="reader-icon"
							aria-label="Remove this bookmark"
							disabled={isBusy}
							onClick={() => onRemove(bookmark)}
						>
							<Icon name="close" />
						</button>
					</div>
				);
			})}
		</div>
	);
};
