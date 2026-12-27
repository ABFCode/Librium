import { useEffect, useRef, useState } from "react";
import type { RuleDraft } from "../../hooks/useTextRules";
import { readBook } from "../../lib/bookText";
import type { Chapter } from "../../lib/chapters";
import type { LocalTextRule } from "../../lib/db";
import { placesOf } from "../../lib/textRules";
import { Icon } from "../Icon";

export type Correcting =
	| { view: "list" }
	| {
			view: "form";
			// Undefined for a new one.
			rule?: LocalTextRule;
			find: string;
			// The words are all of a line, which could be left out everywhere.
			canBeLine?: boolean;
	  };

type Example = { before: string; found: string; after: string; key: string };
type Count = { places: number; examples: Example[] };
const AROUND = 34;

const exampleOf = (
	text: string,
	{ from, to }: { from: number; to: number },
	key: string,
): Example => {
	const start = Math.max(0, from - AROUND);
	const end = Math.min(text.length, to + AROUND);
	return {
		key,
		before: (start > 0 ? "…" : "") + text.slice(start, from),
		found: text.slice(from, to),
		after: text.slice(to, end) + (end < text.length ? "…" : ""),
	};
};

type CountArgs = {
	bookId: string;
	chapters: Chapter[];
	// Examples from after this place could give something away.
	until: { sectionIndex: number; blockIndex: number };
	draft: Pick<RuleDraft, "find" | "isLine">;
	others: LocalTextRule[];
};

/** How often it is in the book, a moment after the last letter. */
const useCount = ({ bookId, chapters, until, draft, others }: CountArgs) => {
	const { find, isLine } = draft;
	const [count, setCount] = useState<(Count & { of: string }) | null>(null);
	const of = `${isLine} ${find}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the book and the other corrections stay while this is open
	useEffect(() => {
		if (!find.trim()) {
			return;
		}
		let isOver = false;
		const timer = window.setTimeout(() => {
			const rule = { find, isLine, replace: "", createdAt: Date.now() };
			const placesIn = placesOf(rule, others);
			const sections = [
				...new Set(chapters.map(({ orderIndex }) => orderIndex)),
			];
			let at = 0;
			let places = 0;
			const examples: Example[] = [];
			void readBook(bookId, chapters, 40, (parts) => {
				for (const texts of parts) {
					const section = sections[at++];
					for (const [block, text] of texts.entries()) {
						const isRead =
							section < until.sectionIndex ||
							(section === until.sectionIndex && block <= until.blockIndex);
						const found = placesIn(text);
						places += found.length;
						if (isRead && found.length > 0 && examples.length < 3) {
							examples.push(exampleOf(text, found[0], `${places}`));
						}
					}
				}
				return !isOver;
			})
				.then((isDone) => {
					if (isDone && !isOver) {
						setCount({ places, examples, of });
					}
				})
				.catch(() => {});
		}, 250);
		return () => {
			isOver = true;
			window.clearTimeout(timer);
		};
	}, [of]);
	return count?.of === of ? count : null;
};

const times = (count: number) =>
	`${count.toLocaleString()} ${count === 1 ? "place" : "places"}`;

type FormProps = Omit<CountArgs, "draft" | "others"> & {
	correcting: Extract<Correcting, { view: "form" }>;
	rules: LocalTextRule[];
	series?: string;
	hasFocus: boolean;
	onSave: (draft: RuleDraft, message: string) => void;
	onDelete?: () => void;
	onBack: () => void;
};

const CorrectionForm = ({
	correcting,
	rules,
	series,
	bookId,
	chapters,
	until,
	hasFocus,
	onSave,
	onDelete,
	onBack,
}: FormProps) => {
	const { rule } = correcting;
	const [find, setFind] = useState(correcting.find);
	const [replace, setReplace] = useState(rule?.replace ?? "");
	const [isLine, setIsLine] = useState(rule?.isLine ?? false);
	const [isForSeries, setIsForSeries] = useState(
		rule ? Boolean(rule.series) : Boolean(series),
	);
	const count = useCount({
		bookId,
		chapters,
		until,
		draft: { find, isLine },
		others: rules.filter((other) => other !== rule && !other.isOff),
	});
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (hasFocus) {
			input.current?.focus({ preventScroll: true });
		}
	}, [hasFocus]);
	const isSame = !isLine && find === replace;
	return (
		<form
			className="reader-correction"
			onSubmit={(event) => {
				event.preventDefault();
				if (!find.trim() || isSame) {
					return;
				}
				onSave(
					{
						// One for a series stays with the book it was made in.
						bookId: isForSeries ? (rule?.bookId ?? bookId) : bookId,
						series: isForSeries ? (series ?? rule?.series) : undefined,
						find: find.trim(),
						replace: isLine ? "" : replace.trim(),
						isLine,
						isOff: undefined,
					},
					count ? `Corrected in ${times(count.places)}` : "Corrected",
				);
			}}
		>
			{correcting.canBeLine || rule?.isLine || !correcting.find ? (
				<fieldset className="reader-choice" aria-label="What to correct">
					<button
						type="button"
						aria-pressed={!isLine}
						onClick={() => setIsLine(false)}
					>
						Change words
					</button>
					<button
						type="button"
						aria-pressed={isLine}
						onClick={() => setIsLine(true)}
					>
						Leave out the line
					</button>
				</fieldset>
			) : null}
			<label>
				In the book
				<input
					ref={correcting.find ? undefined : input}
					type="text"
					autoComplete="off"
					autoCapitalize="off"
					maxLength={400}
					value={find}
					onChange={(event) => setFind(event.target.value)}
				/>
			</label>
			{isLine ? null : (
				<label>
					Show instead
					<input
						ref={correcting.find ? input : undefined}
						type="text"
						autoComplete="off"
						autoCapitalize="off"
						maxLength={400}
						placeholder="Nothing, leave it out"
						value={replace}
						onChange={(event) => setReplace(event.target.value)}
					/>
				</label>
			)}
			{series || rule?.series ? (
				<fieldset className="reader-choice" aria-label="Where">
					<button
						type="button"
						aria-pressed={isForSeries}
						onClick={() => setIsForSeries(true)}
					>
						Whole series
					</button>
					<button
						type="button"
						aria-pressed={!isForSeries}
						onClick={() => setIsForSeries(false)}
					>
						This book
					</button>
				</fieldset>
			) : null}
			<div className="reader-examples" role="status">
				<p>
					{!find.trim()
						? "The words as they are in the book."
						: !count
							? "Counting"
							: count.places === 0
								? "Not in this book."
								: `In ${times(count.places)} of this book`}
				</p>
				{count?.examples.map(({ key, before, found, after }) => (
					<q key={key}>
						{before}
						<del>{found}</del>
						{replace.trim() && !isLine ? <ins>{replace.trim()}</ins> : null}
						{after}
					</q>
				))}
			</div>
			<div className="reader-correction-ends">
				{onDelete ? (
					<button type="button" className="btn btn-ghost" onClick={onDelete}>
						Delete
					</button>
				) : (
					<button type="button" className="btn btn-ghost" onClick={onBack}>
						Cancel
					</button>
				)}
				<button
					type="submit"
					className="btn btn-primary"
					disabled={!find.trim() || isSame}
				>
					{rule ? "Save" : isLine ? "Leave out" : "Correct"}
				</button>
			</div>
		</form>
	);
};

type CorrectionsProps = Omit<CountArgs, "draft" | "others"> & {
	correcting: Correcting;
	// Those for this book, also what is turned off.
	rules: LocalTextRule[];
	series?: string;
	hasFocus: boolean;
	onView: (correcting: Correcting | null) => void;
	onAdd: (draft: RuleDraft) => void;
	onChange: (clientKey: string, change: Partial<RuleDraft> | "delete") => void;
	onDone: (message: string) => void;
};

/** Corrections to the text: all of this book's, or one of them. */
export const Corrections = ({
	correcting,
	rules,
	onView,
	onAdd,
	onChange,
	onDone,
	...form
}: CorrectionsProps) => {
	const isList = correcting.view === "list";
	const sheet = useRef<HTMLElement>(null);
	useEffect(() => {
		// Not the field, which would bring up a phone's keyboard.
		if (isList || !form.hasFocus) {
			sheet.current?.focus({ preventScroll: true });
		}
	}, [isList, form.hasFocus]);
	return (
		<>
			<div
				className="reader-shade"
				aria-hidden="true"
				onClick={() => onView(null)}
			/>
			<section
				ref={sheet}
				tabIndex={-1}
				className="reader-look is-corrections"
				aria-label="Corrections"
			>
				<div className="reader-look-head">
					{isList ? "Corrections" : "Correct the text"}
					<button
						type="button"
						className="reader-icon"
						aria-label="Close corrections"
						onClick={() => onView(null)}
					>
						<Icon name="close" size={20} />
					</button>
				</div>
				{correcting.view === "form" ? (
					<CorrectionForm
						key={correcting.rule?.clientKey ?? "new"}
						{...form}
						correcting={correcting}
						rules={rules}
						onSave={(draft, message) => {
							if (correcting.rule) {
								onChange(correcting.rule.clientKey, draft);
							} else {
								onAdd(draft);
							}
							onDone(message);
						}}
						onDelete={
							correcting.rule &&
							(() => {
								onChange(correcting.rule?.clientKey ?? "", "delete");
								onDone("Correction deleted");
							})
						}
						onBack={() => onView(null)}
					/>
				) : (
					<>
						{rules.length === 0 ? (
							<p className="reader-correction-note">
								Select a wrong name in the text and choose Correct. It is then
								right all through the book, or its series. The book's file stays
								as it is.
							</p>
						) : (
							<ul className="reader-corrections">
								{rules.map((rule) => (
									<li
										key={rule.clientKey}
										className={rule.isOff ? "is-off" : ""}
									>
										<button
											type="button"
											className="reader-hit"
											onClick={() =>
												onView({ view: "form", rule, find: rule.find })
											}
										>
											<span>
												<del>{rule.find}</del>
												{rule.replace ? <b>{rule.replace}</b> : null}
											</span>
											<small>
												{[
													rule.series ? "Whole series" : "This book",
													rule.isLine
														? "line left out"
														: rule.replace
															? ""
															: "left out",
												]
													.filter(Boolean)
													.join(", ")}
											</small>
										</button>
										<input
											type="checkbox"
											role="switch"
											className="reader-switch"
											aria-label={`Use the correction of ${rule.find}`}
											aria-checked={!rule.isOff}
											checked={!rule.isOff}
											onChange={(event) =>
												onChange(rule.clientKey, {
													isOff: !event.target.checked,
												})
											}
										/>
									</li>
								))}
							</ul>
						)}
						<button
							type="button"
							className="reader-more"
							onClick={() => onView({ view: "form", find: "" })}
						>
							Add a correction
						</button>
					</>
				)}
			</section>
		</>
	);
};
