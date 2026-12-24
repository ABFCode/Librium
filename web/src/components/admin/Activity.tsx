import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { type AccountList, buildFeed, Card, Feed, Quiet } from "./shared";

const SHOWN_STEP = 50;

export const Activity = ({ accounts }: { accounts: AccountList }) => {
	const actions = useQuery(api.adminPanel.recentActions);
	const [shownCount, setShownCount] = useState(SHOWN_STEP);
	const feed = buildFeed(actions ?? [], accounts.all);
	return (
		<Card title="Activity">
			{!actions || !accounts.isLoaded ? (
				<Quiet>Loading…</Quiet>
			) : (
				<Feed entries={feed.slice(0, shownCount)} accounts={accounts} />
			)}
			{actions && feed.length > shownCount ? (
				<button
					type="button"
					className="btn btn-ghost mt-3 text-xs"
					onClick={() => setShownCount(shownCount + SHOWN_STEP)}
				>
					Show more
				</button>
			) : null}
		</Card>
	);
};
