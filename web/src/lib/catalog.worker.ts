import catalogUrl from "../../catalog/gutenberg.bin?url";
import { type CatalogSearch, catalogSearch } from "./catalog";
import { readCatalog } from "./catalogData";

// Loading, indexing and searching never block the reader. Only the visible
// results cross back, and leaving Discover releases the entire index.
async function load() {
	return catalogSearch(await readCatalog(catalogUrl, "discover-index", 1));
}

let ready: ReturnType<typeof load> | undefined;
let latest: CatalogSearch;
self.onmessage = async (event: MessageEvent<CatalogSearch>) => {
	if (
		typeof window !== "undefined" ||
		(event.origin && event.origin !== self.location.origin)
	)
		return;
	latest = event.data;
	try {
		ready ??= load();
		const search = await ready;
		if (event.data === latest) self.postMessage(search(latest));
	} catch {
		self.postMessage(null);
	}
};
