import { isTextImport } from "./convertTextOffThread";
import type { OlderBook } from "./olderBook";

export type SavedBook = {
	bookId: string;
	title: string;
	chapters: number;
	cover?: Blob;
};

export type ImportItem = {
	id: string;
	file: File;
	// asked: it looks like a newer file of a book that is here. Someone has to say.
	status: "waiting" | "importing" | "asked" | "done" | "failed";
	older?: OlderBook;
	// It was said that it is a book of its own.
	isNew?: boolean;
	// Set once the book is on this device and can be read, which is before its
	// backup in the cloud is finished.
	saved?: Omit<SavedBook, "cover"> & { coverUrl?: string };
	error?: string;
	// Added, but with a caveat (the cover didn't upload, say).
	warning?: string;
};

/**
 * Adds one file, reporting as soon as the book can be read, or null if it had
 * to be taken away again. Or only asks, and has added nothing.
 */
export type Importer = (
	file: File,
	onSaved: (book: SavedBook | null) => void,
	isNew?: boolean,
) => Promise<{ warning?: string; older?: OlderBook }>;

const fileKey = (file: File) =>
	`${file.name}-${file.size}-${file.lastModified}`;

export const isBookFile = (file: File) =>
	file.name.toLowerCase().endsWith(".epub") || isTextImport(file.name);

const withCoverUrl = ({ cover, ...book }: SavedBook) => ({
	...book,
	coverUrl: cover ? URL.createObjectURL(cover) : undefined,
});

const keepTabOpen = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * Files on their way into the library. It lives outside the page, so that
 * someone can open a book that is ready while the rest are still coming.
 */
export class ImportQueue {
	private items: ImportItem[] = [];
	private listeners = new Set<() => void>();
	private isRunning = false;
	// Changes when the queue is emptied for another account.
	private generation = 0;
	private owner: string | null = null;

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getItems = () => this.items;

	private set(items: ImportItem[]) {
		this.items = items;
		for (const listener of this.listeners) {
			listener();
		}
	}

	private patch(id: string, patch: Partial<ImportItem>) {
		this.set(
			this.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
		);
	}

	/**
	 * Called when the page opens. Another account must never see these files,
	 * let alone get them, and results of an earlier visit are old news.
	 */
	open(owner: string | null) {
		const isOver =
			!this.isRunning && !this.items.some(({ status }) => status === "asked");
		if (owner !== this.owner || isOver) {
			this.reset();
			this.owner = owner;
		}
	}

	reset() {
		this.generation += 1;
		this.isRunning = false;
		window.removeEventListener("beforeunload", keepTabOpen);
		for (const { saved } of this.items) {
			if (saved?.coverUrl) {
				URL.revokeObjectURL(saved.coverUrl);
			}
		}
		this.set([]);
	}

	/** Its backup is this queue's job until it is through. */
	isImporting(bookId: string): boolean {
		return this.items.some(
			(item) => item.status === "importing" && item.saved?.bookId === bookId,
		);
	}

	/** False if none of them is a book. Files already here are not repeated. */
	add(files: File[], importer: Importer, isSameOwner: () => boolean): boolean {
		const books = files.filter(isBookFile);
		if (books.length === 0) {
			return false;
		}
		const incoming = new Map(books.map((file) => [fileKey(file), file]));
		const kept: ImportItem[] = [];
		for (const item of this.items) {
			const key = fileKey(item.file);
			// Adding a failed file again is another try.
			if (item.status !== "failed" || !incoming.has(key)) {
				kept.push(item);
				incoming.delete(key);
			}
		}
		this.set([
			...kept,
			...Array.from(incoming.values(), (file) => ({
				// Never reused, so a file removed and added again is a new one.
				id: crypto.randomUUID(),
				file,
				status: "waiting" as const,
			})),
		]);
		void this.run(importer, isSameOwner);
		return true;
	}

	retry(id: string, importer: Importer, isSameOwner: () => boolean) {
		this.patch(id, { status: "waiting", error: undefined });
		void this.run(importer, isSameOwner);
	}

	/** It is a book of its own, although there is one of that name. */
	addAsNew(id: string, importer: Importer, isSameOwner: () => boolean) {
		this.patch(id, { status: "waiting", older: undefined, isNew: true });
		void this.run(importer, isSameOwner);
	}

	/** The book that was here has this file now. */
	setUpdated(id: string) {
		const { older } = this.items.find((item) => item.id === id) ?? {};
		if (older) {
			this.patch(id, {
				status: "done",
				saved: {
					bookId: older.bookId,
					title: older.title,
					chapters: older.chapters.after,
				},
			});
		}
	}

	/** One that has started is allowed to finish, never abandoned half-way. */
	remove(ids: string[]) {
		this.set(
			this.items.filter(
				({ id, status }) =>
					(status !== "waiting" && status !== "asked") || !ids.includes(id),
			),
		);
	}

	// One at a time: that keeps memory bounded, and one bad file to itself.
	private async run(importer: Importer, isSameOwner: () => boolean) {
		if (this.isRunning) {
			return;
		}
		this.isRunning = true;
		window.addEventListener("beforeunload", keepTabOpen);
		const { generation } = this;
		const isCurrent = () => generation === this.generation;
		for (;;) {
			const next = this.items.find((item) => item.status === "waiting");
			if (!next) {
				break;
			}
			if (!isSameOwner()) {
				this.reset();
				return;
			}
			this.patch(next.id, { status: "importing" });
			let result: Partial<ImportItem>;
			try {
				const { warning, older } = await importer(
					next.file,
					(book) => {
						if (isCurrent()) {
							this.patch(next.id, {
								saved: book ? withCoverUrl(book) : undefined,
							});
						}
					},
					next.isNew,
				);
				result = older
					? { status: "asked", older }
					: { status: "done", warning };
			} catch (err) {
				result = {
					status: "failed",
					error: err instanceof Error ? err.message : "Import failed",
				};
			}
			if (!isCurrent()) {
				return;
			}
			this.patch(next.id, result);
		}
		this.isRunning = false;
		window.removeEventListener("beforeunload", keepTabOpen);
	}
}

export const importQueue = new ImportQueue();
