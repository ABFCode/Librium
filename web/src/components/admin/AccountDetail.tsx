import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { formatStorage } from "../../lib/quotaErrors";
import { Icon } from "../Icon";
import { Waiting } from "../Waiting";
import { AccountButtons, ChangeLimit } from "./accountActions";
import { Notes } from "./Notes";
import {
	AccountBadges,
	type AdminSearch,
	Ago,
	Card,
	EmailOutcome,
	emailName,
	emailProblemText,
	formatDate,
	Meter,
	ownActionText,
	planName,
	plural,
	Quiet,
	Recent,
	realName,
	State,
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
					{detail ? (
						<Quiet>This account no longer exists.</Quiet>
					) : (
						<Waiting label="Loading" />
					)}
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

	return (
		<>
			<div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
						<h2 className="text-2xl [overflow-wrap:anywhere]">
							{account.email}
						</h2>
						<AccountBadges account={account} />
					</div>
					{realName(account) ? (
						<p className="mt-1 text-[var(--muted)]">{realName(account)}</p>
					) : null}
				</div>
				<AccountButtons account={account} only={["link"]} />
			</div>
			{account.isSuspended ? (
				<p className="mt-2 text-sm text-[var(--danger)]">
					Suspended
					{account.suspendedReason ? `: ${account.suspendedReason}` : ""}
				</p>
			) : null}
			{problem ? (
				<p className="mt-2 text-sm text-[var(--danger)]">{problem}</p>
			) : null}
			<dl className="surface mt-5 grid grid-cols-3 gap-x-4 gap-y-5 p-5 md:grid-cols-[2fr_1fr_1fr_1fr] md:gap-x-8">
				<div className="col-span-3 md:col-span-1">
					<dt className="flex justify-between gap-4 text-xs text-[var(--muted-2)]">
						Stored
						{limitsOn ? (
							<ChangeLimit account={account} className="text-xs" />
						) : null}
					</dt>
					<dd className="mt-1">
						<span className="text-xl font-semibold">
							{account.usedBytes ? formatStorage(account.usedBytes) : "Nothing"}
						</span>
						{limitsOn ? (
							<>
								<span className="ml-2 text-sm text-[var(--muted-2)]">
									of {formatStorage(account.limitBytes)}
									{account.hasOwnLimit ? ", their own limit" : ""}
								</span>
								<div className="mt-2.5">
									<Meter share={storedShare(account)} />
								</div>
							</>
						) : null}
					</dd>
				</div>
				<Fact label="Books">
					{account.bookCount.toLocaleString()}
					{account.stuckUploads ? (
						<span className="mt-0.5 block text-xs font-normal text-[var(--danger)]">
							{account.stuckUploads} never finished uploading
						</span>
					) : null}
				</Fact>
				<Fact label="Last read">
					{account.lastReadAt ? <Ago time={account.lastReadAt} /> : "Never"}
				</Fact>
				<Fact label="Joined">
					<Ago time={account.createdAt} />
				</Fact>
			</dl>
			<div className="mt-4 grid items-start gap-4 md:grid-cols-2">
				<div className="space-y-4">
					<Card
						title="Plan"
						aside={
							<AccountButtons
								account={account}
								only={["giveFree", "removeFree"]}
							/>
						}
					>
						<p className="text-sm">
							{planName(account)}
							{account.hasPaidSupporter && current?.periodEndsAt ? (
								<span className="text-[var(--muted-2)]">
									, {current.willCancel ? "ends" : "renews"}{" "}
									{formatDate(Date.parse(current.periodEndsAt))}
								</span>
							) : null}
						</p>
						{detail.subscriptions === null ? (
							<p className="mt-1 text-sm text-[var(--danger)]">
								Couldn't look up their subscriptions. Check Polar.
							</p>
						) : detail.subscriptions.length === 0 ? (
							<p className="mt-1 text-xs text-[var(--muted-2)]">
								Never subscribed.
							</p>
						) : (
							<ul className="mt-3 divide-y divide-[var(--outline)] border-t border-[var(--outline)] text-sm">
								{detail.subscriptions.map((sub) => (
									<li key={sub.id} className="pt-3 not-last:pb-3">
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
											<State tone={sub.endedAt ? "plain" : "ok"}>
												<span className="first-letter:uppercase">
													{sub.status.replaceAll("_", " ")}
												</span>
											</State>
										</div>
										<p className="mt-1 text-xs text-[var(--muted-2)]">
											Since {formatDate(Date.parse(sub.startedAt))}
											{sub.endedAt
												? `, ended ${formatDate(Date.parse(sub.endedAt))}`
												: ""}
											<br />
											Polar customer:{" "}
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
					<Card title="History">
						{detail.actions.length === 0 ? (
							<Quiet>Nothing yet.</Quiet>
						) : (
							<Recent
								rows={detail.actions.map((entry) => ({
									key: entry.id,
									what: ownActionText(entry.action),
									time: entry.createdAt,
								}))}
							/>
						)}
					</Card>
				</div>
				<div className="space-y-4">
					<Card title="Sign-in">
						<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
							<li className="flex min-h-11 items-center justify-between gap-4 py-2">
								Email
								{account.emailConfirmed ? (
									<State tone="ok">Confirmed</State>
								) : (
									<span className="flex flex-wrap items-center justify-end gap-3">
										<State tone="plain">Not confirmed</State>
										<AccountButtons account={account} only={["confirmEmail"]} />
									</span>
								)}
							</li>
							<li className="flex min-h-11 items-center justify-between gap-4 py-2">
								Two-step sign-in
								<span className="flex flex-wrap items-center justify-end gap-3">
									<State tone={account.hasTwoStep ? "ok" : "plain"}>
										{account.hasTwoStep ? "On" : "Off"}
									</State>
									{account.hasTwoStep && !account.isAdmin ? (
										<AccountButtons account={account} only={["twoStep"]} />
									) : null}
								</span>
							</li>
							{detail.devices.map((device) => (
								<li
									key={device.id}
									className="flex min-h-11 items-center justify-between gap-4 py-2"
								>
									{device.name}
									<span className="text-xs text-[var(--muted-2)]">
										Seen <Ago time={device.lastSeenAt} />
									</span>
								</li>
							))}
							<li className="flex min-h-11 items-center justify-between gap-4 py-2 text-[var(--muted-2)]">
								{detail.devices.length === 0
									? "Not signed in anywhere."
									: `Signed in on ${plural(detail.devices.length, "device")}`}
								{detail.devices.length === 0 ? null : (
									<AccountButtons account={account} only={["signOut"]} />
								)}
							</li>
						</ul>
					</Card>
					<Card title="Emails sent">
						{detail.emails.length === 0 ? (
							<Quiet>None yet.</Quiet>
						) : (
							<Recent
								rows={detail.emails.map((email) => ({
									key: email.id,
									what: (
										<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
											{emailName(email)}
											<EmailOutcome email={email} />
										</span>
									),
									time: email.sentAt,
								}))}
							/>
						)}
					</Card>
				</div>
			</div>
			{account.isAdmin ? (
				<p className="mt-4 px-1 text-xs text-[var(--muted-2)]">
					Your own account can't be suspended or deleted from here.
				</p>
			) : (
				<section
					aria-label="Lock out or delete"
					className="surface mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-4 p-5"
				>
					<div>
						<h2 className="text-lg">Lock out or delete</h2>
						<p className="mt-1 text-xs text-[var(--muted-2)]">
							Suspending keeps everything and can be undone. Deleting can't.
						</p>
					</div>
					<AccountButtons
						account={account}
						only={["suspend", "lift", "delete"]}
					/>
				</section>
			)}
		</>
	);
};

const Fact = ({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) => (
	<div className="md:border-l md:border-[var(--outline)] md:pl-5">
		<dt className="text-xs text-[var(--muted-2)]">{label}</dt>
		<dd className="mt-1 text-base font-semibold md:text-xl">{children}</dd>
	</div>
);
