import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { Card, formatDateTime, useRun } from "./shared";

type Note =
	(typeof api.adminPanel.accountDetail)["_returnType"]["notes"][number];

export const Notes = ({
	accountId,
	notes,
}: {
	accountId: string;
	notes: Note[] | undefined;
}) => {
	const addNote = useMutation(api.adminPanel.addNote);
	const deleteNote = useMutation(api.adminPanel.deleteNote);
	const { run, isBusy } = useRun();
	const [text, setText] = useState("");
	const add = async () => {
		const isSaved = await run(async () => {
			await addNote({ id: accountId, text });
			return "Note saved.";
		});
		if (isSaved) {
			setText("");
		}
	};
	return (
		<Card title="Private notes">
			<form
				onSubmit={(event) => {
					event.preventDefault();
					void add();
				}}
			>
				<textarea
					className="input min-h-16 text-sm"
					rows={2}
					maxLength={2000}
					aria-label="New note"
					placeholder="Only you see these. They're deleted with the account."
					value={text}
					onChange={(event) => setText(event.target.value)}
				/>
				<button
					type="submit"
					className="btn btn-ghost mt-2 text-xs"
					disabled={isBusy || !text.trim()}
				>
					Add note
				</button>
			</form>
			{notes && notes.length > 0 ? (
				<ul className="mt-3 divide-y divide-[var(--outline)] text-sm">
					{notes.map((note) => (
						<li key={note.id} className="py-2.5">
							<p className="whitespace-pre-wrap break-words">{note.text}</p>
							<div className="mt-1 flex justify-between text-xs text-[var(--muted-2)]">
								<span>{formatDateTime(note.createdAt)}</span>
								<button
									type="button"
									className="hover:text-[var(--danger)] hover:underline"
									disabled={isBusy}
									onClick={() =>
										void run(async () => {
											await deleteNote({ noteId: note.id });
											return "Note deleted.";
										})
									}
								>
									Delete note
								</button>
							</div>
						</li>
					))}
				</ul>
			) : null}
		</Card>
	);
};
