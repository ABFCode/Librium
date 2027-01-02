import { useAction, useQuery } from "convex/react";
import { useMemo } from "react";
import { api } from "../../convex/_generated/api";
import { authClient } from "../lib/auth-client";
import { type Edition, gutenbergId } from "../lib/catalog";
import { activeLocalUserId } from "../lib/db";
import { useLastAnswer } from "../lib/keep";
import { useImportFlow } from "./useImportFlow";

async function edgeDownload(id: number) {
	const token = (await authClient.convex.token()).data?.token;
	if (!token) return "unauthorized";
	const response = await fetch(`/api/catalog?id=${id}`, {
		method: "POST",
		headers: { Authorization: `Bearer ${token}` },
		credentials: "omit",
		redirect: "error",
	});
	if (response.status === 401) return "unauthorized";
	if (response.status === 429)
		return (await response.text()) === "limit" ? "limit" : "busy";
	if (
		!response.ok ||
		response.headers.get("content-type") !== "application/epub+zip"
	)
		return "unavailable";
	return await response.arrayBuffer();
}

export function useCatalogImports() {
	const owner = activeLocalUserId();
	const remote = useQuery(api.books.listByOwner);
	const library = useLastAnswer("books", remote);
	const { items, addCatalog } = useImportFlow();
	const download = useAction(api.catalog.download);
	const owned = useMemo(() => {
		const ids = new Map<number, string>();
		for (const book of library ?? []) {
			if (book.gutenbergId) {
				ids.set(book.gutenbergId, book._id);
				continue;
			}
			for (const identifier of book.identifiers ?? []) {
				if (!/^https?:/i.test(identifier.value)) continue;
				const id = gutenbergId(identifier.value);
				if (id) ids.set(id, book._id);
			}
		}
		return ids;
	}, [library]);
	const itemFor = (id: number) => items.find((item) => item.catalog?.id === id);
	const bookId = (id: number) => {
		const item = itemFor(id);
		// Registration precedes parsing into the device database. Wait for local
		// readiness or a finished cloud upload before offering the reader.
		return item && item.status !== "done" ? item.saved?.bookId : owned.get(id);
	};
	const add = ([id, title]: Edition) => {
		if (bookId(id)) return;
		addCatalog({
			id,
			title,
			load: async () => {
				const request = () =>
					(import.meta.env.VITE_CATALOG_EDGE === "true"
						? edgeDownload(id)
						: download({ id })
					).catch(() => {
						throw new Error(
							"Couldn't reach the catalog. Check your connection and try again.",
						);
					});
				let result = await request();
				if (result === "busy") {
					await new Promise((resolve) => setTimeout(resolve, 3100));
					if (activeLocalUserId() !== owner)
						throw new Error("Account changed.");
					result = await request();
				}
				if (result === "unauthorized")
					throw new Error("Sign in again to add a book.");
				if (result === "limit")
					throw new Error("Daily download limit reached. Try again tomorrow.");
				if (result === "busy")
					throw new Error("Wait a few seconds and try again.");
				if (result === "unavailable")
					throw new Error(
						"Couldn't download this edition. Try again or get the EPUB from Project Gutenberg and choose Add books.",
					);
				return new File([result], `pg${id}.epub`, {
					type: "application/epub+zip",
				});
			},
		});
	};
	return { bookId, itemFor, add, ready: remote !== undefined };
}
