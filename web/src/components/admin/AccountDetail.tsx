import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { formatStorage } from "../../lib/quotaErrors";
import { Icon } from "../Icon";
import { AccountButtons } from "./accountActions";
import {
	AccountBadges,
	type AccountList,
	actionEntry,
	Card,
	EmailOutcome,
	emailName,
	emailProblemText,
	Feed,
	formatDate,
	formatDateTime,
	Meter,
	Quiet,
	realName,
	storedShare,
} from "./shared";

export const AccountDetail = ({
	id,
	accounts,
	limitsOn,
}: {
	id: string;
	accounts: AccountList;
	limitsOn: boolean;
}) => {
	const account = accounts.all.find((a) => a.id === id);
	return (
		<div>
			<Link
				to="/admin"
				search={{ tab: "accounts" }}
				className="inline-flex items-center gap-1.5 text-sm text-[var(--muted-2)] hover:text-[var(--ink)]"
			>
				<Icon name="arrow-left" size={16} />
				All accounts
			</Link>
			{account ? (
				<Detail account={account} accounts={accounts} limitsOn={limitsOn} />
			) : (
				<div className="surface mt-4 p-5">
					<Quiet>
						{accounts.isLoaded ? "This account no longer exists." : "Loading…"}
					</Quiet>
				</div>
			)}
		</div>
	);
};

const Detail = ({
	account,
	accounts,
	limitsOn,
}: {
	account: AdminAccount;
	accounts: AccountList;
	limitsOn: boolean;
}) => {
	const detail = useQuery(api.adminPanel.accountDetail, { id: account.id });
	const problem = account.lastEmail && emailProblemText(account.lastEmail);
	const subscription =
		typeof detail?.subscription === "object" ? detail.subscription : null;
	const plan = account.isBillingUnknown
		? "Unknown, check Polar"
		: account.hasPaidSupporter
			? `Supporter${
					subscription?.endsAt
						? `, ${subscription.isCancelled ? "ends" : "renews"} ${formatDate(Date.parse(subscription.endsAt))}`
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
		["Books", account.bookCount.toLocaleString()],
	];

	return (
		<>
			<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
				<h2 className="break-all text-2xl">{account.email}</h2>
				<AccountBadges account={account} />
			</div>
			{realName(account) ? (
				<p className="mt-1 text-[var(--muted)]">{realName(account)}</p>
			) : null}
			{problem ? (
				<p className="mt-2 text-sm text-[var(--danger)]">{problem}</p>
			) : null}
			<div className="mt-4">
				<AccountButtons account={account} />
			</div>
			<div className="mt-5 grid items-start gap-4 md:grid-cols-2">
				<div className="space-y-4">
					<Card title="Usage">
						<div className="mb-2 flex justify-between text-sm">
							<span>{formatStorage(account.usedBytes)} stored</span>
							<span className="text-[var(--muted-2)]">
								{limitsOn
									? `of ${formatStorage(account.limitBytes)}`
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
					<Card title="Emails sent">
						{!detail ? (
							<Quiet>Loading…</Quiet>
						) : detail.emails.length === 0 ? (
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
						{!detail ? (
							<Quiet>Loading…</Quiet>
						) : detail.devices.length === 0 ? (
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
					<Card title="What you did">
						{!detail ? (
							<Quiet>Loading…</Quiet>
						) : detail.actions.length === 0 ? (
							<Quiet>Nothing yet.</Quiet>
						) : (
							<div className="-my-2">
								<Feed
									entries={detail.actions.map(actionEntry)}
									accounts={accounts}
								/>
							</div>
						)}
					</Card>
				</div>
			</div>
		</>
	);
};
