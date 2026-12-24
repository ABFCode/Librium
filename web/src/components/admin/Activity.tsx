import { usePaginatedQuery } from "convex-helpers/react";
import { api } from "../../../convex/_generated/api";
import { Waiting } from "../Waiting";
import { ActionText, ByDay, Card, Quiet, TimeOfDay } from "./shared";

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
				<Waiting label="Loading" />
			) : results.length === 0 ? (
				<Quiet>Nothing yet.</Quiet>
			) : (
				<ByDay entries={results} timeOf={(entry) => entry.createdAt}>
					{(entry) => (
						<div className="flex items-baseline justify-between gap-4 py-2">
							<span className="min-w-0">
								<ActionText entry={entry} />
							</span>
							<TimeOfDay time={entry.createdAt} />
						</div>
					)}
				</ByDay>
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
