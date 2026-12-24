import { usePaginatedQuery } from "convex-helpers/react";
import { api } from "../../../convex/_generated/api";
import { type AccountList, buildFeed, Card, Feed, Quiet } from "./shared";

const PAGE_SIZE = 50;

export const Activity = ({ accounts }: { accounts: AccountList }) => {
	const { results, status, loadMore } = usePaginatedQuery(
		api.adminPanel.listActions,
		{},
		{ initialNumItems: PAGE_SIZE },
	);
	const isAll = status === "Exhausted";
	const feed = buildFeed(
		results,
		accounts.all,
		isAll ? 0 : results[results.length - 1]?.createdAt,
	);
	return (
		<Card title="Activity">
			{status === "LoadingFirstPage" || !accounts.isLoaded ? (
				<Quiet>Loading…</Quiet>
			) : (
				<Feed entries={feed} accounts={accounts} />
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
