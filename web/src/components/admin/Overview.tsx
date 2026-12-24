import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { formatStorage } from "../../lib/quotaErrors";
import { BarList, type Column, ColumnChart } from "./charts";
import {
	AccountLink,
	type AccountList,
	type AdminSearch,
	buildFeed,
	Card,
	Chips,
	DAY_MS,
	Feed,
	formatDate,
	plural,
	Quiet,
	type SiteStatus,
	storedShare,
} from "./shared";

const RANGES = [
	{ key: "7", label: "7 days", days: 7, bucketDays: 1 },
	{ key: "30", label: "30 days", days: 30, bucketDays: 1 },
	{ key: "91", label: "3 months", days: 91, bucketDays: 7 },
] as const;

const INVITE_LIFE_MS = 7 * DAY_MS;

const utcDate = (time: number): string =>
	new Date(time).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});

/** Splits the last `days` UTC days, today included, into equal columns. */
export const makeColumns = (
	now: number,
	days: number,
	bucketDays: number,
	valueIn: (from: number, to: number) => number | null,
): Column[] => {
	const end = Math.floor(now / DAY_MS) * DAY_MS + DAY_MS;
	const size = bucketDays * DAY_MS;
	return Array.from({ length: days / bucketDays }, (_, i) => {
		const from = end - days * DAY_MS + i * size;
		return {
			key: from,
			short: utcDate(from),
			label:
				bucketDays === 1
					? utcDate(from)
					: `${utcDate(from)} to ${utcDate(from + size - DAY_MS)}`,
			value: valueIn(from, from + size),
		};
	});
};

const Tile = ({
	label,
	value,
	detail,
}: {
	label: string;
	value: string;
	detail?: string;
}) => (
	<div className="surface px-5 py-4">
		<div className="text-xs text-[var(--muted-2)]">{label}</div>
		<div className="mt-1 font-[family-name:var(--font-body)] text-2xl font-semibold">
			{value}
		</div>
		<div className="mt-1 min-h-4 text-xs text-[var(--muted-2)]">{detail}</div>
	</div>
);

export const Overview = ({
	accounts,
	status,
}: {
	accounts: AccountList;
	status: SiteStatus | undefined;
}) => {
	const [rangeKey, setRangeKey] =
		useState<(typeof RANGES)[number]["key"]>("30");
	const range = RANGES.find((r) => r.key === rangeKey) ?? RANGES[1];
	const recorded = useQuery(api.adminPanel.dailyReaders);
	const actions = useQuery(api.adminPanel.recentActions);

	const { all, isLoaded } = accounts;
	const now = Date.now();
	const since = now - range.days * DAY_MS;
	const today = Math.floor(now / DAY_MS) * DAY_MS;
	const sum = (pick: (account: (typeof all)[number]) => number) =>
		all.reduce((total, account) => total + pick(account), 0);
	const readSince = (time: number) =>
		all.filter((account) => (account.lastReadAt ?? 0) >= time).length;
	const bookTimes = all.flatMap((account) => account.recentBookTimes);
	const countBetween = (times: number[]) => (from: number, to: number) =>
		times.filter((time) => time >= from && time < to).length;
	const columns = (valueIn: (from: number, to: number) => number | null) =>
		makeColumns(now, range.days, range.bucketDays, valueIn);

	// Today isn't over, so it is counted live.
	const readersByDay = new Map([
		...(recorded ?? []).map((d) => [d.day, d.activeReaders] as const),
		[today, readSince(today)] as const,
	]);
	const firstRecorded = Math.min(...readersByDay.keys());
	const readersBetween = (from: number, to: number) => {
		const days = [...readersByDay].filter(([day]) => day >= from && day < to);
		return days.length === 0
			? null
			: days.reduce((total, [, count]) => total + count, 0) / days.length;
	};

	const newAccounts = all.filter((a) => a.createdAt >= since).length;
	const newBooks = bookTimes.filter((time) => time >= since).length;
	const readers = readSince(since);
	const paid = all.filter((a) => a.hasPaidSupporter).length;
	const free = all.filter((a) => a.hasFreeSupporter).length;
	// Partial counts would read as real ones.
	const known = (value: string) => (isLoaded ? value : "–");

	const recency = [
		{ key: "day", label: "Last 24 hours", from: now - DAY_MS },
		{ key: "week", label: "Earlier this week", from: now - 7 * DAY_MS },
		{ key: "month", label: "Earlier this month", from: now - 30 * DAY_MS },
		{ key: "older", label: "Longer ago", from: 1 },
		{ key: "never", label: "Never", from: 0 },
	].map((row, index, rows) => {
		const to = index === 0 ? Number.POSITIVE_INFINITY : rows[index - 1].from;
		const value = all.filter((account) => {
			const time = account.lastReadAt ?? 0;
			return time >= row.from && time < to;
		}).length;
		return { ...row, value, display: value.toLocaleString() };
	});

	return (
		<div className="space-y-4">
			<Attention accounts={accounts} status={status} now={now} />
			<div className="pt-2">
				<Chips
					label="Period"
					options={RANGES}
					value={rangeKey}
					onChange={setRangeKey}
				/>
			</div>
			<div className="grid grid-cols-2 gap-3 md:grid-cols-5">
				<Tile
					label="Accounts"
					value={known(all.length.toLocaleString())}
					detail={known(`${newAccounts.toLocaleString()} new`)}
				/>
				<Tile
					label="Readers"
					value={known(readers.toLocaleString())}
					detail={known(
						all.length
							? `${Math.round((readers / all.length) * 100)}% of accounts`
							: "",
					)}
				/>
				<Tile
					label="Books"
					value={known(sum((a) => a.bookCount).toLocaleString())}
					detail={known(`${newBooks.toLocaleString()} added`)}
				/>
				<Tile
					label="Stored"
					value={known(formatStorage(sum((a) => a.usedBytes)))}
					detail="Right now"
				/>
				<Tile
					label="Supporters"
					value={known(
						all.filter((a) => a.plan === "supporter").length.toLocaleString(),
					)}
					detail={known(
						`${paid} paying${status?.payments === "test" && paid ? " (test)" : ""}, ${free} free`,
					)}
				/>
			</div>
			<div className="grid gap-4 md:grid-cols-3">
				<ColumnChart
					title="New accounts"
					columns={columns(countBetween(all.map((a) => a.createdAt)))}
					formatValue={(value) => plural(value, "account")}
				/>
				<ColumnChart
					title="Readers per day"
					note={
						firstRecorded > since
							? `Recorded since ${formatDate(firstRecorded + DAY_MS / 2)}.`
							: range.bucketDays > 1
								? "Average day of each week."
								: undefined
					}
					columns={columns(readersBetween)}
					formatValue={(value) =>
						Number.isInteger(value)
							? plural(value, "reader")
							: `${value.toFixed(1)} readers a day`
					}
				/>
				<ColumnChart
					title="Books added"
					columns={columns(countBetween(bookTimes))}
					formatValue={(value) => plural(value, "book")}
				/>
			</div>
			<p className="text-xs text-[var(--muted-2)]">
				Days start at midnight UTC. Deleted accounts and books aren't counted.
			</p>
			<div className="grid gap-4 pt-2 md:grid-cols-3">
				<BarList
					title="Last time people read"
					rows={recency}
					empty="No accounts yet."
				/>
				<BarList
					title="Using the most storage"
					rows={[...all]
						.sort((a, b) => b.usedBytes - a.usedBytes)
						.slice(0, 5)
						.filter((account) => account.usedBytes > 0)
						.map((account) => ({
							key: account.id,
							label: <AccountLink account={account} />,
							value: account.usedBytes,
							display: formatStorage(account.usedBytes),
						}))}
					empty="Nothing is stored yet."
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
					{actions && isLoaded ? (
						<Feed
							entries={buildFeed(actions, all).slice(0, 5)}
							accounts={accounts}
						/>
					) : (
						<Quiet>Loading…</Quiet>
					)}
				</Card>
			</div>
		</div>
	);
};

const Attention = ({
	accounts: { all, isLoaded },
	status,
	now,
}: {
	accounts: AccountList;
	status: SiteStatus | undefined;
	now: number;
}) => {
	const count = (matches: (account: (typeof all)[number]) => boolean) =>
		all.filter(matches).length;
	const badEmails = count((a) => Boolean(a.lastEmail?.isProblem));
	const staleInvites = count(
		(a) =>
			a.isInvitePending &&
			(a.lastEmail?.sentAt ?? a.createdAt) < now - INVITE_LIFE_MS,
	);
	const nearlyFull = count(
		(a) => Boolean(status?.storageLimitsOn) && storedShare(a) >= 0.9,
	);
	const items: { text: string; search: AdminSearch }[] = [];
	if (badEmails) {
		items.push({
			text: `${plural(badEmails, "account")} didn't get our last email`,
			search: { tab: "accounts", show: "email" },
		});
	}
	if (staleInvites) {
		items.push({
			text: `${plural(staleInvites, "invite")} ran out before being used`,
			search: { tab: "accounts", show: "invited" },
		});
	}
	if (nearlyFull) {
		items.push({
			text: `${plural(nearlyFull, "account")} nearly out of storage`,
			search: { tab: "accounts", show: "full" },
		});
	}
	if (status && !status.emailConfigured) {
		items.push({
			text: "Email isn't set up, so nobody can be invited or reset a password",
			search: { tab: "settings" },
		});
	} else if (status && !status.bounceReportsOn) {
		items.push({
			text: "Bounce reports aren't set up, so emails that never arrive go unnoticed",
			search: { tab: "settings" },
		});
	}
	if (status?.signupsOpen && !status.emailConfirmationRequired) {
		items.push({
			text: "Sign-ups are open and people don't have to confirm their email",
			search: { tab: "settings" },
		});
	}

	return (
		<Card title="Needs attention">
			{!status || !isLoaded ? (
				<Quiet>Checking…</Quiet>
			) : items.length === 0 ? (
				<Quiet>Nothing right now.</Quiet>
			) : (
				<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
					{items.map((item) => (
						<li key={item.text}>
							<Link
								to="/admin"
								search={item.search}
								className="flex items-center justify-between gap-4 py-2.5 hover:text-[var(--accent)]"
							>
								<span className="flex items-baseline gap-2.5">
									<span aria-hidden="true" className="text-[var(--danger)]">
										●
									</span>
									{item.text}
								</span>
								<span className="shrink-0 text-xs text-[var(--muted-2)]">
									Look
								</span>
							</Link>
						</li>
					))}
				</ul>
			)}
		</Card>
	);
};
