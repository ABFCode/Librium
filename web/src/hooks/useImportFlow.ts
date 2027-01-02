import { useConvex, useMutation } from "convex/react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api } from "../../convex/_generated/api";
import { activeLocalUserId, db } from "../lib/db";
import { makeImporter } from "../lib/importBook";
import { importQueue } from "../lib/importQueue";

export const useImportFlow = () => {
	const convex = useConvex();
	const registerImport = useMutation(api.books.registerImport);
	const items = useSyncExternalStore(
		importQueue.subscribe,
		importQueue.getItems,
	);
	const [error, setError] = useState<string | null>(null);
	const owner = activeLocalUserId();
	useEffect(() => importQueue.open(owner), [owner]);

	const importer = useMemo(
		() => makeImporter({ convex, registerImport, database: db }),
		[convex, registerImport],
	);
	const isSameOwner = () => activeLocalUserId() === owner;

	return {
		items,
		error,
		setError,
		addFiles: (files: FileList | File[]) => {
			const isAdded = importQueue.add(Array.from(files), importer, isSameOwner);
			setError(
				isAdded ? null : "Only EPUB, .txt, and .md files are supported.",
			);
		},
		retry: (id: string) => importQueue.retry(id, importer, isSameOwner),
		remove: (ids: string[]) => importQueue.remove(ids),
		addAsNew: (id: string) => importQueue.addAsNew(id, importer, isSameOwner),
		setUpdated: (id: string) => importQueue.setUpdated(id),
	};
};
