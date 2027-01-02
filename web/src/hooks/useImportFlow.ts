import { useConvex, useMutation } from "convex/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../../convex/_generated/api";
import { activeLocalUserId, db } from "../lib/db";
import { makeImporter } from "../lib/importBook";
import { type CatalogImport, importQueue } from "../lib/importQueue";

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

	const importer = makeImporter({ convex, registerImport, database: db });
	const isSameOwner = () => activeLocalUserId() === owner;

	return {
		items,
		error,
		setError,
		addCatalog: (catalog: CatalogImport) =>
			importQueue.addCatalog(catalog, importer, isSameOwner),
		addFiles: (files: FileList | File[]) => {
			const isAdded = importQueue.add(Array.from(files), importer, isSameOwner);
			setError(
				isAdded
					? null
					: "Only EPUB, Kindle, .txt, and .md files are supported.",
			);
		},
		retry: (id: string) => importQueue.retry(id, importer, isSameOwner),
		remove: (ids: string[]) => importQueue.remove(ids),
	};
};
