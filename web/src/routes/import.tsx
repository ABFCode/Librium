import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { Cover } from "../components/BookCard";
import { Icon } from "../components/Icon";
import { StillBook } from "../components/OpenBook";
import { RequireAuth } from "../components/RequireAuth";
import { useImportFlow } from "../hooks/useImportFlow";
import { filesFromDataTransfer, picked } from "../lib/fileTree";
import type { ImportItem } from "../lib/importQueue";
import { useLastAnswer } from "../lib/keep";
import { drawAheadOnDevice } from "../lib/openBook/ahead";
import { formatStorage } from "../lib/quotaErrors";

export const Route = createFileRoute("/import")({
	component: ImportPage,
	staticData: { scene: true },
});

function ImportPage() {
	return (
		<RequireAuth
			fallback={
				<div className="scene is-full">
					<div className="scene-picture" aria-hidden="true">
						<StillBook view="full" />
					</div>
				</div>
			}
		>
			<AddBooks />
		</RequireAuth>
	);
}

// Only meaningful while limits are on. Otherwise the line stays silent.
function StorageLine() {
	const storage = useLastAnswer("storage", useQuery(api.quota.getStorage));
	if (!storage?.enforced || storage.limitBytes === null) {
		// Its room, so that nothing moves whether there is a limit or not.
		return <p className="scene-small">&nbsp;</p>;
	}
	const isNearlyFull = storage.usedBytes / storage.limitBytes >= 0.9;
	return (
		<p className="scene-small">
			{formatStorage(storage.usedBytes)} of {formatStorage(storage.limitBytes)}{" "}
			used
			{isNearlyFull
				? ". To make room, delete books you don't need, or see Account & storage behind your initial."
				: ""}
		</p>
	);
}

const plural = (count: number) =>
	`${count.toLocaleString()} book${count === 1 ? "" : "s"}`;

function AddBooks() {
	const { items, error, setError, addFiles, retry, remove } = useImportFlow();
	const [isDragging, setIsDragging] = useState(false);
	// The newest are what the library shows first.
	const newest = items.some(
		(item) => item.status === "waiting" || item.status === "importing",
	)
		? ""
		: items
				.flatMap((item) => item.saved?.bookId ?? [])
				.slice(-8)
				.reverse()
				.join();
	useEffect(() => {
		if (newest) {
			void drawAheadOnDevice(newest.split(","));
		}
	}, [newest]);
	const filesRef = useRef<HTMLInputElement>(null);
	const folderRef = useRef<HTMLInputElement>(null);
	const addRef = useRef(addFiles);
	addRef.current = addFiles;

	// The whole page takes files, not just a box in the middle of it.
	useEffect(() => {
		const isFiles = (event: DragEvent) =>
			event.dataTransfer?.types.includes("Files");
		const over = (event: DragEvent) => {
			if (isFiles(event)) {
				event.preventDefault();
				setIsDragging(true);
			}
		};
		const leave = (event: DragEvent) => {
			// null: out of the window, not merely onto another element.
			if (event.relatedTarget === null) {
				setIsDragging(false);
			}
		};
		const drop = (event: DragEvent) => {
			if (!isFiles(event) || !event.dataTransfer) {
				return;
			}
			event.preventDefault();
			setIsDragging(false);
			filesFromDataTransfer(event.dataTransfer)
				.then((files) => files.length > 0 && addRef.current(files))
				.catch(() => setError("Could not read the dropped files."));
		};
		window.addEventListener("dragover", over);
		window.addEventListener("dragleave", leave);
		window.addEventListener("drop", drop);
		return () => {
			window.removeEventListener("dragover", over);
			window.removeEventListener("dragleave", leave);
			window.removeEventListener("drop", drop);
		};
	}, [setError]);

	const pick = (event: React.ChangeEvent<HTMLInputElement>) => {
		if (event.target.files?.length) {
			addFiles(picked(event.target.files));
		}
		event.target.value = "";
	};
	const inputs = (
		<>
			<input
				ref={filesRef}
				hidden
				type="file"
				multiple
				aria-label="Files to add"
				accept=".epub,.mobi,.azw3,.azw,.prc,.txt,.md,.markdown,application/epub+zip,application/x-mobipocket-ebook,application/vnd.amazon.ebook,application/vnd.amazon.mobi8-ebook,text/plain,text/markdown"
				onChange={pick}
			/>
			<input
				ref={folderRef}
				hidden
				type="file"
				multiple
				aria-label="Folder to add"
				{...{ webkitdirectory: "" }}
				onChange={pick}
			/>
		</>
	);
	const problem = error ? (
		<p className="scene-problem" role="alert">
			{error}
		</p>
	) : null;

	if (items.length === 0) {
		return (
			<section className={`scene is-full ${isDragging ? "is-dragging" : ""}`}>
				<div className="scene-picture" aria-hidden="true">
					<StillBook view="full" />
				</div>
				<div className="scene-welcome page-width">
					<h1>{isDragging ? "Let go to add them" : "Drop your books here"}</h1>
					<p>EPUB, Kindle, .txt and .md files, or a whole folder.</p>
					<div className="scene-actions">
						<button
							type="button"
							className="pill"
							onClick={() => filesRef.current?.click()}
						>
							Choose files
						</button>
						<button
							type="button"
							className="scene-link"
							onClick={() => folderRef.current?.click()}
						>
							Choose a folder
						</button>
						<Link className="scene-link" to="/discover">
							Browse free books
						</Link>
					</div>
					{problem}
					<StorageLine />
					{inputs}
				</div>
			</section>
		);
	}

	const waiting = items.filter((item) => item.status === "waiting");
	const isBusy =
		waiting.length > 0 || items.some((item) => item.status === "importing");
	// What is on this device counts, even if its backup is still to come.
	const added = items.filter(
		(item) =>
			item.status === "done" || (item.status === "failed" && item.saved),
	).length;
	const lost = items.filter(
		(item) => item.status === "failed" && !item.saved,
	).length;
	const share = (item: ImportItem) =>
		item.status === "waiting" ? 0 : item.status === "importing" ? 0.5 : 1;
	const progress =
		items.reduce((total, item) => total + share(item), 0) / items.length;

	return (
		<>
			<section className={`scene is-adding ${isDragging ? "is-dragging" : ""}`}>
				<div className="scene-picture" aria-hidden="true">
					<StillBook view="strip" progress={progress} />
				</div>
				<div className="page-width">
					<h1 role="status">
						{isBusy
							? `Adding ${plural(items.length)}`
							: added === 0
								? "That didn't work"
								: `${plural(added)} added`}
					</h1>
					<p>
						{isBusy
							? "Open any that are ready. The rest keep coming while Librium stays open."
							: lost === 0
								? `${added === 1 ? "It's" : "They're"} in your library.`
								: `${plural(lost)} couldn't be added. The reason is under ${lost === 1 ? "it" : "each one"}.`}
					</p>
					<div className="scene-actions">
						<button
							type="button"
							className="scene-link"
							onClick={() => filesRef.current?.click()}
						>
							Add more
						</button>
						{waiting.length > 1 ? (
							<button
								type="button"
								className="scene-link"
								onClick={() => remove(waiting.map((item) => item.id))}
							>
								Stop the {waiting.length.toLocaleString()} waiting
							</button>
						) : null}
						{isBusy || added === 0 ? null : (
							<Link className="scene-link" to="/library">
								Go to your library
							</Link>
						)}
					</div>
					{problem}
					{inputs}
				</div>
			</section>
			<div className="book-grid import-grid page-width">
				{items.map((item) => (
					<ImportCard
						key={item.id}
						item={item}
						onRetry={() => retry(item.id)}
						onRemove={() => remove([item.id])}
					/>
				))}
			</div>
		</>
	);
}

const describe = (item: ImportItem): string => {
	const chapters = item.saved
		? `${item.saved.chapters.toLocaleString()} chapter${item.saved.chapters === 1 ? "" : "s"}`
		: "";
	switch (item.status) {
		case "waiting":
			return "Waiting";
		case "importing":
			return item.saved ? "Backing up. You can read it now." : "Opening";
		case "done":
			return item.warning ?? chapters;
		case "failed":
			return item.saved
				? "Saved on this device. Cloud backup incomplete."
				: (item.error ?? "Couldn't add this file");
	}
};

function ImportCard({
	item,
	onRetry,
	onRemove,
}: {
	item: ImportItem;
	onRetry: () => void;
	onRemove: () => void;
}) {
	const { saved, status, file } = item;
	const isLost = status === "failed" && !saved;
	const cover = saved ? (
		<Cover title={saved.title} url={saved.coverUrl} />
	) : (
		<Cover title={file.name}>
			{status === "importing" ? <span className="cover-busy" /> : null}
		</Cover>
	);
	return (
		<div
			className={`book-card import-item ${isLost ? "is-lost" : ""}`}
			data-status={status}
		>
			{saved ? (
				<Link
					to="/reader/$bookId"
					params={{ bookId: saved.bookId }}
					className="block"
					title={saved.title}
				>
					{cover}
				</Link>
			) : (
				cover
			)}
			<div className="book-meta">
				{saved ? <div className="book-title">{saved.title}</div> : null}
				<div className="import-state">{describe(item)}</div>
				{isLost ? (
					<button type="button" className="import-retry" onClick={onRetry}>
						Try again
					</button>
				) : null}
				{status === "waiting" ? (
					<button type="button" className="icon-btn" onClick={onRemove}>
						<span className="sr-only">Don't add {file.name}</span>
						<Icon name="close" size={14} />
					</button>
				) : null}
			</div>
		</div>
	);
}
