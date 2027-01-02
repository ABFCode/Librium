import { useConvex } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { db } from "../lib/db";
import { reportProblem } from "../lib/deviceLog";
import {
	applyUpdate,
	type BookUpdate,
	prepareUpdate,
	updateErrorMessage,
} from "../lib/updateBook";
import { Modal } from "./Modal";
import { Waiting } from "./Waiting";

type UpdateBookDialogProps = {
	bookId: string;
	title: string;
	// Chosen already, on the page where books are added.
	file?: File;
	onClose: () => void;
	onUpdated?: () => void;
};

type Step =
	| { name: "choose" }
	| { name: "read" }
	| { name: "look"; update: BookUpdate }
	| { name: "update"; update: BookUpdate }
	| { name: "done"; update: BookUpdate };

const SHOWN = 4;
const plural = (count: number, one: string) =>
	`${count.toLocaleString()} ${one}${count === 1 ? "" : "s"}`;
const keepTabOpen = (event: BeforeUnloadEvent) => event.preventDefault();

const lostText = ({ bookmarks, highlights }: BookUpdate["lost"]) =>
	[
		bookmarks.length ? plural(bookmarks.length, "bookmark") : "",
		highlights.length ? plural(highlights.length, "highlight") : "",
	]
		.filter(Boolean)
		.join(" and ");

const Findings = ({ update }: { update: BookUpdate }) => {
	const { chapters, place, lost, isOtherBook } = update;
	const more = chapters.after - chapters.before;
	const gone = [...lost.bookmarks, ...lost.highlights].filter(Boolean);
	return (
		<div className="flex flex-col gap-3 text-sm text-[var(--muted)]">
			{isOtherBook ? (
				<p className="text-[var(--danger)]" role="alert">
					Little of this book is in that file. It may be another book.
				</p>
			) : null}
			<p>
				<b className="text-[var(--ink)]">
					{more > 0
						? `${plural(more, "new chapter")}.`
						: more < 0
							? `${plural(-more, "chapter")} fewer.`
							: "As many chapters as before."}
				</b>{" "}
				{chapters.before.toLocaleString()} now,{" "}
				{chapters.after.toLocaleString()} in the file.
			</p>
			{place ? (
				<p>
					{place.isExact
						? `You go on where you are, in "${place.chapter}".`
						: `The words at your place aren't in the file. You go on near it, in "${place.chapter}".`}
				</p>
			) : null}
			{lostText(lost) ? (
				<div>
					<p>
						{lostText(lost)} can't be found in the file. Nothing is deleted.{" "}
						{lost.bookmarks.length + lost.highlights.length === 1
							? "It stays near where it was."
							: "They stay near where they were."}
					</p>
					<ul className="mt-2 flex flex-col gap-1 text-xs">
						{gone.slice(0, SHOWN).map((words, i) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a list that is only shown
							<li key={i} className="truncate">
								{words}
							</li>
						))}
						{gone.length > SHOWN ? (
							<li>and {(gone.length - SHOWN).toLocaleString()} more</li>
						) : null}
					</ul>
				</div>
			) : (
				<p>Your bookmarks, highlights, collections and corrections stay.</p>
			)}
		</div>
	);
};

/** A newer file for a book. Shows what it changes before anything is changed. */
export const UpdateBookDialog = ({
	bookId,
	title,
	file,
	onClose,
	onUpdated,
}: UpdateBookDialogProps) => {
	const convex = useConvex();
	const [database] = useState(() => db);
	const [step, setStep] = useState<Step>(
		file ? { name: "read" } : { name: "choose" },
	);
	const [error, setError] = useState<string | null>(null);
	const input = useRef<HTMLInputElement>(null);
	const isGone = useRef(false);
	useEffect(() => {
		isGone.current = false;
		return () => {
			isGone.current = true;
		};
	}, []);
	const deps = { convex, database, bookId };

	const read = async (chosen: File) => {
		setError(null);
		setStep({ name: "read" });
		try {
			const update = await prepareUpdate(deps, chosen);
			if (!isGone.current) {
				setStep({ name: "look", update });
			}
		} catch (err) {
			if (!isGone.current) {
				setError(updateErrorMessage(err));
				setStep({ name: "choose" });
			}
		}
	};
	const latestRead = useRef(read);
	latestRead.current = read;
	useEffect(() => {
		if (file) {
			void latestRead.current(file);
		}
	}, [file]);

	const update = async (ready: BookUpdate) => {
		setError(null);
		setStep({ name: "update", update: ready });
		window.addEventListener("beforeunload", keepTabOpen);
		try {
			await applyUpdate(deps, ready);
			onUpdated?.();
			if (!isGone.current) {
				setStep({ name: "done", update: ready });
			}
		} catch (err) {
			reportProblem("book", "A book couldn't be updated", err);
			if (!isGone.current) {
				setError(updateErrorMessage(err, ready.blob.size));
				setStep({ name: "look", update: ready });
			}
		} finally {
			window.removeEventListener("beforeunload", keepTabOpen);
		}
	};

	const isBusy = step.name === "update";
	const close = () => {
		if (!isBusy) {
			onClose();
		}
	};
	return (
		<Modal
			label="Update from file"
			onClose={close}
			panelClassName="surface w-full max-w-md p-6"
		>
			<h2 className="text-xl">Update from file</h2>
			<p className="mt-1 mb-4 truncate text-sm text-[var(--muted-2)]">
				{title}
			</p>
			{error ? (
				<p className="mb-4 text-sm text-[var(--danger)]" role="alert">
					{error}
				</p>
			) : null}
			{step.name === "choose" ? (
				<p className="text-sm text-[var(--muted)]">
					Choose a newer file of this book, for example one with more chapters.
					It takes the place of the old file on all your devices. You see what
					changes first.
				</p>
			) : step.name === "read" ? (
				<Waiting label="Reading the file" />
			) : step.name === "done" ? (
				<p className="text-sm text-[var(--muted)]" role="status">
					Updated. Your other devices get the new text when you open the book
					there.
				</p>
			) : (
				<Findings update={step.update} />
			)}
			<input
				ref={input}
				hidden
				type="file"
				aria-label="Newer file of this book"
				accept=".epub,.txt,.md,.markdown,application/epub+zip,text/plain,text/markdown"
				onChange={(event) => {
					const chosen = event.target.files?.[0];
					event.target.value = "";
					if (chosen) {
						void read(chosen);
					}
				}}
			/>
			<div className="mt-5 flex justify-end gap-2">
				{step.name === "done" ? null : (
					<button
						type="button"
						className="btn btn-ghost text-xs"
						disabled={isBusy}
						onClick={close}
					>
						Cancel
					</button>
				)}
				{step.name === "choose" ? (
					<button
						type="button"
						className="btn btn-primary text-xs"
						onClick={() => input.current?.click()}
					>
						Choose a file
					</button>
				) : step.name === "look" || step.name === "update" ? (
					<button
						type="button"
						className="btn btn-primary text-xs"
						disabled={isBusy}
						onClick={() => void update(step.update)}
					>
						{isBusy
							? "Updating…"
							: step.update.isOtherBook
								? "Update anyway"
								: "Update"}
					</button>
				) : step.name === "done" ? (
					<button
						type="button"
						className="btn btn-primary text-xs"
						onClick={close}
					>
						Done
					</button>
				) : null}
			</div>
		</Modal>
	);
};
