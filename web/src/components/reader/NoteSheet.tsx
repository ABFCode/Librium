import { useEffect, useRef, useState } from "react";
import type { HighlightColor } from "../../../convex/highlightColor";
import { Icon } from "../Icon";
import { MarkColors } from "./MarkColors";

const LONGEST_NOTE = 5_000;

type NoteSheetProps = {
	// The words as they are shown.
	text: string;
	color: HighlightColor;
	note?: string;
	onSave: (change: { color: HighlightColor; note?: string }) => void;
	// Not for one that isn't there yet.
	onRemove?: () => void;
	/** What was written is saved then as well. */
	onClose: () => void;
};

/** A highlight with its note. */
export const NoteSheet = ({
	text,
	onSave,
	onRemove,
	onClose,
	...saved
}: NoteSheetProps) => {
	const [color, setColor] = useState(saved.color);
	const [note, setNote] = useState(saved.note ?? "");
	const field = useRef<HTMLTextAreaElement>(null);
	// However it is closed, what was written stays: with a tap beside it, which only
	// meant the keyboard, with Escape, or by going elsewhere.
	const latest = useRef({ color, note, onSave, isDone: false });
	latest.current = { ...latest.current, color, note, onSave };
	const before = useRef(saved.note ?? "");
	useEffect(
		() => () => {
			const { color, note, onSave, isDone } = latest.current;
			if (!isDone && note.trim() && note.trim() !== before.current.trim()) {
				onSave({ color, note: note.trim() });
			}
		},
		[],
	);
	const done = (act: () => void) => {
		latest.current.isDone = true;
		act();
	};
	useEffect(() => {
		const input = field.current;
		input?.focus({ preventScroll: true });
		input?.setSelectionRange(input.value.length, input.value.length);
	}, []);
	return (
		<>
			<div className="reader-shade" aria-hidden="true" onClick={onClose} />
			<section className="reader-look is-corrections" aria-label="Note">
				<div className="reader-look-head">
					Note
					<button
						type="button"
						className="reader-icon"
						aria-label="Close note"
						onClick={onClose}
					>
						<Icon name="close" size={20} />
					</button>
				</div>
				<form
					className="reader-correction"
					onSubmit={(event) => {
						event.preventDefault();
						done(() => onSave({ color, note: note.trim() || undefined }));
					}}
				>
					<q className="reader-marked" data-color={color}>
						{text}
					</q>
					<textarea
						ref={field}
						aria-label="Your note"
						placeholder="What do you want to remember?"
						rows={4}
						maxLength={LONGEST_NOTE}
						value={note}
						onChange={(event) => setNote(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
								event.currentTarget.form?.requestSubmit();
							}
						}}
					/>
					<div className="reader-correction-ends">
						<MarkColors current={color} onColor={setColor} />
						{onRemove ? (
							<button
								type="button"
								className="btn btn-ghost"
								onClick={() => done(onRemove)}
							>
								Remove
							</button>
						) : null}
						<button type="submit" className="btn btn-primary">
							Save
						</button>
					</div>
				</form>
			</section>
		</>
	);
};
