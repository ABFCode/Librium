import { usePaginatedQuery } from "convex-helpers/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import {
	AccountLink,
	type AccountList,
	Card,
	Chips,
	EmailOutcome,
	emailName,
	formatDateTime,
	Quiet,
	type SiteStatus,
} from "./shared";

const FILTERS = [
	{ key: "all", label: "Everything" },
	{ key: "problems", label: "Problems" },
] as const;

export const Emails = ({
	accounts,
	status,
}: {
	accounts: AccountList;
	status: SiteStatus | undefined;
}) => {
	const [show, setShow] = useState<(typeof FILTERS)[number]["key"]>("all");
	const {
		results,
		status: loading,
		loadMore,
	} = usePaginatedQuery(api.adminPanel.listEmails, {}, { initialNumItems: 50 });
	const byId = new Map(accounts.all.map((account) => [account.id, account]));
	const shown = results.filter((email) => show === "all" || email.isProblem);

	return (
		<Card
			title="Emails sent"
			aside={
				<Chips label="Show" options={FILTERS} value={show} onChange={setShow} />
			}
		>
			{status && !status.bounceReportsOn ? (
				<p className="mb-4 rounded-[var(--radius-md)] bg-[var(--surface-2)] px-4 py-3 text-sm text-[var(--muted)]">
					Bounce reports aren't set up, so "Sent" only means it left Librium.
					Settings explains how to turn them on.
				</p>
			) : null}
			{loading === "LoadingFirstPage" ? (
				<Quiet>Loading…</Quiet>
			) : shown.length === 0 ? (
				<Quiet>
					{show === "problems"
						? "No problems in the emails loaded so far."
						: "No emails yet. Invites, password links and email confirmations show up here."}
				</Quiet>
			) : (
				<ul className="divide-y divide-[var(--outline)] text-sm">
					{shown.map((email) => {
						const account = byId.get(email.externalId);
						return (
							<li
								key={email.id}
								className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2.5 md:grid-cols-[minmax(0,1fr)_10rem_8rem_12rem]"
							>
								{account ? (
									<AccountLink account={account} className="font-medium" />
								) : (
									<span className="text-[var(--muted-2)]">
										{accounts.isLoaded ? "Deleted account" : "…"}
									</span>
								)}
								<span className="order-3 text-[var(--muted)] md:order-none">
									{emailName(email)}
								</span>
								<span className="text-right md:text-left" title={email.reason}>
									<EmailOutcome email={email} />
								</span>
								<span className="order-4 text-right text-xs text-[var(--muted-2)] md:order-none">
									{formatDateTime(email.sentAt)}
								</span>
							</li>
						);
					})}
				</ul>
			)}
			{loading === "CanLoadMore" || loading === "LoadingMore" ? (
				<button
					type="button"
					className="btn btn-ghost mt-3 text-xs"
					disabled={loading === "LoadingMore"}
					onClick={() => loadMore(50)}
				>
					Load older emails
				</button>
			) : null}
		</Card>
	);
};
