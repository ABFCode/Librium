import { Link } from "@tanstack/react-router";
import { usePaginatedQuery } from "convex-helpers/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { Waiting } from "../Waiting";
import {
	AccountLink,
	ByDay,
	Card,
	Chips,
	EmailOutcome,
	emailName,
	Quiet,
	type SiteStatus,
	TimeOfDay,
} from "./shared";

const FILTERS = [
	{ key: "all", label: "Everything" },
	{ key: "problems", label: "Problems" },
] as const;

export const Emails = ({ status }: { status: SiteStatus | undefined }) => {
	const [show, setShow] = useState<(typeof FILTERS)[number]["key"]>("all");
	const {
		results,
		status: loading,
		loadMore,
	} = usePaginatedQuery(api.adminPanel.listEmails, {}, { initialNumItems: 50 });

	const shown = results.filter((email) => show === "all" || email.isProblem);

	return (
		<Card
			title="Emails sent"
			aside={
				<Chips label="Show" options={FILTERS} value={show} onChange={setShow} />
			}
		>
			{status && !status.bounceReportsOn ? (
				<p className="-mt-2 mb-5 text-sm text-[var(--muted-2)]">
					"Sent" only means it left Librium.{" "}
					<Link
						to="/admin"
						search={{ tab: "settings" }}
						className="text-[var(--accent)] hover:underline"
					>
						Set up bounce reports
					</Link>{" "}
					to see what arrived.
				</p>
			) : null}
			{loading === "LoadingFirstPage" ? (
				<Waiting label="Loading" />
			) : shown.length === 0 ? (
				<Quiet>
					{show === "problems"
						? "No problems in the emails loaded so far."
						: "No emails yet. Invites, password links and email confirmations show up here."}
				</Quiet>
			) : (
				<ByDay entries={shown} timeOf={(email) => email.sentAt}>
					{(email) => (
						<div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-0.5 py-2 md:grid-cols-[minmax(0,1fr)_11rem_9rem_5rem]">
							{email.email ? (
								<AccountLink
									account={{ id: email.externalId, email: email.email }}
									className="truncate font-medium"
								/>
							) : (
								<span className="text-[var(--muted-2)]">Deleted account</span>
							)}
							<span className="order-3 text-[var(--muted)] md:order-none">
								{emailName(email)}
							</span>
							<span className="order-4 text-right md:order-none md:text-left">
								<EmailOutcome email={email} />
							</span>
							<span className="text-right">
								<TimeOfDay time={email.sentAt} />
							</span>
							{email.isProblem && email.reason ? (
								<span className="order-5 col-span-full text-xs text-[var(--muted-2)]">
									Reason given: {email.reason}
								</span>
							) : null}
						</div>
					)}
				</ByDay>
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
