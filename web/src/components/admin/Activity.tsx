import { usePaginatedQuery } from "convex-helpers/react";
import { api } from "../../../convex/_generated/api";
import { Card, Feed, Quiet } from "./shared";

const PAGE_SIZE = 50;

export const Activity = () => {
	const { results, status, loadMore } = usePaginatedQuery(
		api.adminPanel.listActions,
		{},
		{ initialNumItems: PAGE_SIZE },
	);
	return (
		<Card title="Activity">
			{status === "LoadingFirstPage" ? (
				<Quiet>Loading…</Quiet>
			) : results.length === 0 ? (
				<Quiet>Nothing yet.</Quiet>
			) : (
				<Feed entries={results} />
			)}
			{status === "CanLoadMore" || status === "LoadingMore" ? (
				<button
					type="button"
					className="btn btn-ghost mt-3 text-xs"
					disabled={status === "LoadingMore"}
					onClick={() => loadMore(PAGE_SIZE)}
				>
					Load older activity
				</button>
			) : null}
		</Card>
	);
};
