import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { formatStorage } from "../../lib/quotaErrors";
import { Icon } from "../Icon";
import { AccountButtons } from "./accountActions";
import { Notes } from "./Notes";
import {
	AccountBadges,
	AccountFeed,
	type AdminSearch,
	Badge,
	Card,
	EmailOutcome,
	emailName,
	emailProblemText,
	formatDate,
	formatDateTime,
	Meter,
	Quiet,
	realName,
	storedShare,
} from "./shared";

type DetailData = (typeof api.adminPanel.accountDetail)["_returnType"];

export const AccountDetail = ({
	id,
	limitsOn,
	search,
}: {
	id: string;
	limitsOn: boolean;
	search: AdminSearch;
}) => {
	const detail = useQuery(api.adminPanel.accountDetail, { id });
	return (
		<div>
			<Link
				to="/admin"
				search={{ ...search, account: undefined }}
				className="inline-flex items-center gap-1.5 text-sm text-[var(--muted-2)] hover:text-[var(--ink)]"
			>
				<Icon name="arrow-left" size={16} />
				{search.q || search.show ? "Back to the list" : "All accounts"}
			</Link>
			{detail?.account ? (
				<Detail account={detail.account} detail={detail} limitsOn={limitsOn} />
			) : (
				<div className="surface mt-4 p-5">
					<Quiet>
						{detail ? "This account no longer exists." : "Loading…"}
					</Quiet>
				</div>
			)}
		</div>
	);
};

const Detail = ({
	account,
	detail,
	limitsOn,
}: {
	account: AdminAccount;
	detail: DetailData;
	limitsOn: boolean;
}) => {
	const problem = account.lastEmail && emailProblemText(account.lastEmail);
	const current = detail.subscriptions?.find((sub) => !sub.endedAt);
	const plan = account.isBillingUnknown
		? "Unknown, check Polar"
		: account.hasPaidSupporter
			? `Supporter${
					current?.periodEndsAt
						? `, ${current.willCancel ? "ends" : "renews"} ${formatDate(Date.parse(current.periodEndsAt))}`
						: ""
				}`
			: account.hasFreeSupporter
				? "Supporter, given for free"
				: "Free";
	const facts: [string, React.ReactNode][] = [
		["Plan", plan],
		["Joined", formatDate(account.createdAt)],
		[
			"Last read",
			account.lastReadAt ? formatDateTime(account.lastReadAt) : "Never",
		],
		["Email confirmed", account.emailConfirmed ? "Yes" : "No"],
		["Two-step sign-in", account.hasTwoStep ? "On" : "Off"],
		[
			"Books",
			account.stuckUploads
				? `${account.bookCount.toLocaleString()}, ${account.stuckUploads} never finished uploading`
				: account.bookCount.toLocaleString(),
		],
	];

	return (
		<>
			<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
				<h2 className="text-2xl [overflow-wrap:anywhere]">{account.email}</h2>
				<AccountBadges account={account} />
			</div>
			{realName(account) ? (
				<p className="mt-1 text-[var(--muted)]">{realName(account)}</p>
			) : null}
			{account.isSuspended && account.suspendedReason ? (
				<p className="mt-2 text-sm text-[var(--danger)]">
					Suspended: {account.suspendedReason}
				</p>
			) : null}
			{problem ? (
				<p className="mt-2 text-sm text-[var(--danger)]">{problem}</p>
			) : null}
			<div className="mt-4">
				<AccountButtons account={account} kind="helpful" />
			</div>
			<div className="mt-5 grid items-start gap-4 md:grid-cols-2">
				<div className="space-y-4">
					<Card title="Usage">
						<div className="mb-2 flex justify-between text-sm">
							<span>{formatStorage(account.usedBytes)} stored</span>
							<span className="text-[var(--muted-2)]">
								{limitsOn
									? `of ${formatStorage(account.limitBytes)}${account.hasOwnLimit ? ", own limit" : ""}`
									: "Limits are off"}
							</span>
						</div>
						{limitsOn ? <Meter share={storedShare(account)} /> : null}
						<dl className="mt-4 divide-y divide-[var(--outline)] text-sm">
							{facts.map(([label, value]) => (
								<div key={label} className="flex justify-between gap-4 py-2">
									<dt className="text-[var(--muted-2)]">{label}</dt>
									<dd className="text-right">{value}</dd>
								</div>
							))}
						</dl>
					</Card>
					<Card title="Payments">
						{detail.subscriptions === null ? (
							<p className="text-sm text-[var(--danger)]">
								Couldn't look up their subscriptions. Check Polar.
							</p>
						) : detail.subscriptions.length === 0 ? (
							<Quiet>Never subscribed.</Quiet>
						) : (
							<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
								{detail.subscriptions.map((sub) => (
									<li key={sub.id} className="py-2.5">
										<div className="flex items-center justify-between gap-4">
											<span>
												{sub.amountCents !== null && sub.currency
													? new Intl.NumberFormat(undefined, {
															style: "currency",
															currency: sub.currency.toUpperCase(),
														}).format(sub.amountCents / 100)
													: "Subscription"}
												{sub.interval ? ` a ${sub.interval}` : ""}
											</span>
											<Badge tone={sub.endedAt ? "plain" : "ok"}>
												{sub.status.replaceAll("_", " ")}
											</Badge>
										</div>
										<p className="mt-1 text-xs text-[var(--muted-2)]">
											Since {formatDate(Date.parse(sub.startedAt))}
											{sub.endedAt
												? `, ended ${formatDate(Date.parse(sub.endedAt))}`
												: ""}
											. To find it in Polar:{" "}
											<span className="select-all break-all">
												{sub.customerId}
											</span>
										</p>
									</li>
								))}
							</ul>
						)}
					</Card>
					<Notes accountId={account.id} notes={detail.notes} />
					<Card title="Emails sent">
						{detail.emails.length === 0 ? (
							<Quiet>None yet.</Quiet>
						) : (
							<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
								{detail.emails.map((email) => (
									<li
										key={email.id}
										className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
									>
										<span className="flex items-center gap-2">
											{emailName(email)}
											<EmailOutcome email={email} />
										</span>
										<span className="text-xs text-[var(--muted-2)]">
											{formatDateTime(email.sentAt)}
										</span>
									</li>
								))}
							</ul>
						)}
					</Card>
				</div>
				<div className="space-y-4">
					<Card title="Signed in on">
						{detail.devices.length === 0 ? (
							<Quiet>Not signed in anywhere.</Quiet>
						) : (
							<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
								{detail.devices.map((device) => (
									<li
										key={device.id}
										className="flex justify-between gap-4 py-2"
									>
										<span>{device.name}</span>
										<span className="text-[var(--muted-2)]">
											Seen {formatDate(device.lastSeenAt)}
										</span>
									</li>
								))}
							</ul>
						)}
					</Card>
					<Card title="History">
						{detail.actions.length === 0 ? (
							<Quiet>Nothing yet.</Quiet>
						) : (
							<AccountFeed entries={detail.actions} />
						)}
					</Card>
					<Card
						title={account.isAdmin ? "Your own account" : "Lock out or delete"}
					>
						{account.isAdmin ? (
							<Quiet>It can't be suspended or deleted from here.</Quiet>
						) : (
							<AccountButtons account={account} kind="drastic" />
						)}
					</Card>
				</div>
			</div>
		</>
	);
};
