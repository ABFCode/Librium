import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { formatStorage } from "../../lib/quotaErrors";
import { Icon } from "../Icon";
import { Waiting } from "../Waiting";
import { BarList, ColumnChart } from "./charts";
import { overdueJobs } from "./Health";
import { makeColumns, RANGES, type RangeKey, utcDate } from "./periods";
import {
	type AccountList,
	ActionText,
	type AdminSearch,
	Card,
	Chips,
	DAY_MS,
	isInviteExpired,
	isNearlyFull,
	plural,
	Quiet,
	Recent,
	type ServiceHealth,
	type SiteStatus,
} from "./shared";

const Total = ({
	label,
	value,
	detail,
	search,
}: {
	label: string;
	value: string;
	detail?: string;
	search: AdminSearch;
}) => (
	<Link
		to="/admin"
		search={search}
		className="group border-[var(--outline)] px-5 py-4 odd:border-r md:border-r md:last:border-r-0 [&:nth-child(n+3)]:border-t md:[&:nth-child(n+3)]:border-t-0"
	>
		<span className="block text-xs text-[var(--muted-2)] group-hover:text-[var(--ink)]">
			{label}
		</span>
		<span className="mt-1 flex flex-wrap items-baseline gap-x-2">
			<span className="text-2xl font-semibold">{value}</span>
			<span className="text-xs text-[var(--muted-2)]">{detail}</span>
		</span>
	</Link>
);

export const Overview = ({
	accounts,
	status,
}: {
	accounts: AccountList;
	status: SiteStatus | undefined;
}) => {
	const [rangeKey, setRangeKey] = useState<RangeKey>("30");
	const range = RANGES.find((r) => r.key === rangeKey) ?? RANGES[1];
	const recorded = useQuery(api.adminPanel.dailyReaders);
	const health = useQuery(api.adminPanel.serviceHealth);
	const actions = useQuery(api.adminPanel.listActions, {
		paginationOpts: { numItems: 5, cursor: null },
	});

	const { all, isLoaded } = accounts;
	const now = Date.now();
	const today = Math.floor(now / DAY_MS) * DAY_MS;
	// The same days the charts show, so tiles and charts always agree.
	const since = today + DAY_MS - range.days * DAY_MS;
	const sum = (pick: (account: (typeof all)[number]) => number) =>
		all.reduce((total, account) => total + pick(account), 0);
	const readSince = (time: number) =>
		all.filter((account) => (account.lastReadAt ?? 0) >= time).length;
	const booksBetween = (from: number, to: number) =>
		all.reduce(
			(total, account) =>
				account.addedDays.reduce(
					(sum, d) => (d.day >= from && d.day < to ? sum + d.count : sum),
					total,
				),
			0,
		);
	const countBetween = (times: number[]) => (from: number, to: number) =>
		times.filter((time) => time >= from && time < to).length;
	const columns = (valueIn: (from: number, to: number) => number | null) =>
		makeColumns(now, range.days, range.bucketDays, valueIn);

	// Days nobody read have no record, but days before the first one are
	// unknown, which is not zero.
	const readersByDay = new Map(
		(recorded ?? []).map((d) => [d.day, d.activeReaders]),
	);
	const firstRecorded = Math.min(today, ...readersByDay.keys());
	const readersBetween = (from: number, to: number) => {
		const start = Math.max(from, firstRecorded);
		const end = Math.min(to, today + DAY_MS);
		if (start >= end) {
			return null;
		}
		let total = 0;
		for (let day = start; day < end; day += DAY_MS) {
			total += readersByDay.get(day) ?? 0;
		}
		return total / ((end - start) / DAY_MS);
	};
	const readerNotes = [
		range.bucketDays > 1
			? "Bars show an average day of each week."
			: "Bars show people per day.",
		firstRecorded > since ? `Counted since ${utcDate(firstRecorded)}.` : null,
	].filter((note) => note !== null);

	const newAccounts = all.filter((a) => a.createdAt >= since).length;
	const newBooks = booksBetween(since, today + DAY_MS);
	const readers = readSince(since);
	const paid = all.filter((a) => a.hasPaidSupporter).length;
	const free = all.filter(
		(a) => a.hasFreeSupporter && !a.hasPaidSupporter,
	).length;
	// Partial counts would read as real ones.
	const known = (value: string) => (isLoaded ? value : "–");

	const recency = [
		{ key: "day", label: "Last 24 hours", from: now - DAY_MS },
		{ key: "week", label: "2 to 7 days ago", from: now - 7 * DAY_MS },
		{ key: "month", label: "8 to 30 days ago", from: now - 30 * DAY_MS },
		{ key: "older", label: "Longer ago", from: 1 },
		{ key: "never", label: "Never", from: 0 },
	].map((row, index, rows) => {
		const to = index === 0 ? Number.POSITIVE_INFINITY : rows[index - 1].from;
		const value = all.filter((account) => {
			const time = account.lastReadAt ?? 0;
			return time >= row.from && time < to;
		}).length;
		return { key: row.key, label: row.label, value };
	});

	return (
		<div className="space-y-4">
			<Attention accounts={accounts} status={status} health={health} />
			<div className="surface grid grid-cols-2 overflow-hidden md:grid-cols-4">
				<Total
					label="Accounts"
					value={known(all.length.toLocaleString())}
					search={{ tab: "accounts" }}
				/>
				<Total
					label="Supporters"
					value={known((paid + free).toLocaleString())}
					detail={known(
						`${paid.toLocaleString()} paying${status?.payments === "test" && paid ? " (test)" : ""}, ${free.toLocaleString()} free`,
					)}
					search={{ tab: "accounts", show: "supporters" }}
				/>
				<Total
					label="Books"
					value={known(sum((a) => a.bookCount).toLocaleString())}
					search={{ tab: "accounts", sort: "books" }}
				/>
				<Total
					label="Stored"
					value={known(formatStorage(sum((a) => a.usedBytes)))}
					search={{ tab: "storage" }}
				/>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-3 pt-4">
				<h2 className="text-xl">The last {range.label}</h2>
				<Chips
					label="Period"
					options={RANGES}
					value={rangeKey}
					onChange={setRangeKey}
				/>
			</div>
			<div className="grid gap-4 md:grid-cols-3">
				<ColumnChart
					title="Readers"
					headline={known(readers.toLocaleString())}
					detail={known(`of ${plural(all.length, "account")}`)}
					isLoading={!recorded || !isLoaded}
					note={readerNotes.join(" ")}
					columns={columns(readersBetween)}
					formatValue={(value) =>
						Number.isInteger(value)
							? plural(value, "reader")
							: `${value.toFixed(1)} readers a day`
					}
				/>
				<ColumnChart
					title="New accounts"
					headline={newAccounts.toLocaleString()}
					detail="joined"
					isLoading={!isLoaded}
					columns={columns(countBetween(all.map((a) => a.createdAt)))}
					formatValue={(value) => plural(value, "account")}
				/>
				<ColumnChart
					title="New books"
					headline={newBooks.toLocaleString()}
					detail="added"
					isLoading={!isLoaded}
					columns={columns(booksBetween)}
					formatValue={(value) => plural(value, "book")}
				/>
			</div>
			<p className="text-xs text-[var(--muted-2)]">
				Days start at midnight UTC, and today isn't over. New accounts and books
				leave out any deleted since.
			</p>
			<div className="grid items-start gap-4 pt-2 md:grid-cols-2">
				<BarList
					title="When people last read"
					isLoading={!isLoaded}
					rows={recency}
					empty="No accounts yet."
				/>
				<Card
					title="Recent activity"
					aside={
						<Link
							to="/admin"
							search={{ tab: "activity" }}
							className="text-xs text-[var(--muted-2)] hover:text-[var(--ink)] hover:underline"
						>
							See all
						</Link>
					}
				>
					{!actions ? (
						<Waiting label="Loading" />
					) : actions.page.length === 0 ? (
						<Quiet>Nothing yet.</Quiet>
					) : (
						<Recent
							rows={actions.page.map((entry) => ({
								key: entry.id,
								what: <ActionText entry={entry} />,
								time: entry.createdAt,
							}))}
						/>
					)}
				</Card>
			</div>
		</div>
	);
};

const Attention = ({
	accounts: { all, isLoaded },
	status,
	health,
}: {
	accounts: AccountList;
	status: SiteStatus | undefined;
	health: ServiceHealth | undefined;
}) => {
	const count = (matches: (account: (typeof all)[number]) => boolean) =>
		all.filter(matches).length;
	const isSpam = (a: (typeof all)[number]) => a.lastEmail?.outcome === "spam";
	const spam = count(isSpam);
	const lostEmails = count((a) => Boolean(a.lastEmail?.isProblem)) - spam;
	const staleInvites = count(isInviteExpired);
	const unconfirmed = count((a) => !a.emailConfirmed);
	const nearlyFull = status?.storageLimitsOn ? count(isNearlyFull) : 0;
	const unknownPlans = count((a) => a.isBillingUnknown);
	// Something is wrong, or it can wait.
	const items: { text: string; isUrgent: boolean; search: AdminSearch }[] = [];
	const overdue = health ? overdueJobs(health) : [];
	if (overdue.length) {
		items.push({
			text: `A daily job hasn't finished: ${overdue.join(", ")}`,
			isUrgent: true,
			search: { tab: "settings" },
		});
	}
	const problems = useQuery(api.adminPanel.listProblems)?.filter(
		(problem) => problem.fixedAt === undefined,
	);
	if (problems?.length) {
		items.push({
			text: `${plural(problems.length, "problem")} on people's devices`,
			isUrgent: true,
			search: { tab: "errors" },
		});
	}
	const stuck = count((a) => a.stuckUploads > 0);
	if (stuck) {
		items.push({
			text: `${plural(stuck, "account")} with a book that never finished uploading`,
			isUrgent: true,
			search: { tab: "accounts", show: "stuck" },
		});
	}
	if (unknownPlans) {
		items.push({
			text: `Couldn't look up the plan of ${plural(unknownPlans, "account")}, who may be paying`,
			isUrgent: true,
			search: { tab: "accounts", show: "plan" },
		});
	}
	if (lostEmails) {
		items.push({
			text: `${plural(lostEmails, "account")} didn't get our last email`,
			isUrgent: true,
			search: { tab: "accounts", show: "email" },
		});
	}
	if (spam) {
		items.push({
			text: `${plural(spam, "account")} marked our last email as spam`,
			isUrgent: true,
			search: { tab: "accounts", show: "email" },
		});
	}
	if (status?.emailConfirmationRequired && unconfirmed) {
		items.push({
			text: `${plural(unconfirmed, "account")} can't sign in before confirming their email`,
			isUrgent: true,
			search: { tab: "accounts", show: "unconfirmed" },
		});
	}
	if (staleInvites) {
		items.push({
			text: `${plural(staleInvites, "invite")} ran out before being used`,
			isUrgent: false,
			search: { tab: "accounts", show: "expired" },
		});
	}
	if (nearlyFull) {
		items.push({
			text: `${plural(nearlyFull, "account")} nearly out of storage`,
			isUrgent: false,
			search: { tab: "accounts", show: "full" },
		});
	}
	if (status && !status.emailConfigured) {
		items.push({
			text: "Email isn't set up, so nobody can be invited or reset a password",
			isUrgent: true,
			search: { tab: "settings" },
		});
	} else if (status && !status.bounceReportsOn) {
		items.push({
			text: "Bounce reports aren't set up, so lost emails go unnoticed",
			isUrgent: false,
			search: { tab: "settings" },
		});
	}
	if (status?.signupsOpen && !status.emailConfirmationRequired) {
		items.push({
			text: "Sign-ups are open without email confirmation",
			isUrgent: false,
			search: { tab: "settings" },
		});
	}

	if (status && isLoaded && items.length === 0) {
		return (
			<p className="surface flex items-center gap-2.5 px-5 py-4 text-sm">
				<span className="text-[var(--ok)]">
					<Icon name="check" size={16} />
				</span>
				Nothing needs attention.
			</p>
		);
	}
	return (
		<Card title="Needs attention">
			{!status || !isLoaded ? (
				<Waiting label="Loading" />
			) : (
				<div className="-mt-2 -mb-3 overflow-hidden">
					<ul className="-mt-px grid text-sm md:grid-cols-2 md:gap-x-10">
						{items
							.sort((a, b) => Number(b.isUrgent) - Number(a.isUrgent))
							.map((item) => (
								<li
									key={item.text}
									className="border-t border-[var(--outline)]"
								>
									<Link
										to="/admin"
										search={item.search}
										className="group flex h-full items-center gap-3 py-3"
									>
										<span
											aria-hidden="true"
											className={`h-2 w-2 shrink-0 rounded-full ${item.isUrgent ? "bg-[var(--danger)]" : "border border-[var(--muted-2)]"}`}
										/>
										<span className="min-w-0 flex-1 group-hover:underline">
											{item.text}
										</span>
										<span className="text-[var(--muted-2)]">
											<Icon name="chevron-right" size={16} />
										</span>
									</Link>
								</li>
							))}
					</ul>
				</div>
			)}
		</Card>
	);
};
