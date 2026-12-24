import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { formatStorage } from "../../lib/quotaErrors";
import { BarList, type Column, ColumnChart } from "./charts";
import { overdueJobs } from "./Health";
import {
	AccountLink,
	type AccountList,
	type AdminSearch,
	Card,
	Chips,
	DAY_MS,
	Feed,
	isInviteExpired,
	isNearlyFull,
	plural,
	Quiet,
	type ServiceHealth,
	type SiteStatus,
} from "./shared";

const MB = 1024 * 1024;
const GB = 1024 * MB;

const RANGES = [
	{ key: "7", label: "7 days", days: 7, bucketDays: 1 },
	{ key: "30", label: "30 days", days: 30, bucketDays: 1 },
	{ key: "91", label: "3 months", days: 91, bucketDays: 7 },
] as const;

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
	<div className="surface px-5 py-4 last:col-span-2 md:last:col-span-1">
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
		range.bucketDays > 1 ? "The average day of each week." : null,
		firstRecorded > since
			? `Recorded since ${utcDate(firstRecorded)}. Shaded days are unknown.`
			: null,
	].filter((note) => note !== null);

	// The bucket is measured once a day, so a week shows its last measurement.
	const measured = health?.storage ?? [];
	const isBig = measured.some((d) => d.bytes >= 5 * GB);
	const unit = isBig ? GB : MB;
	const storedAt = (from: number, to: number) => {
		const inside = measured.filter((d) => d.day >= from && d.day < to);
		return inside.length ? inside[inside.length - 1].bytes / unit : null;
	};
	const firstMeasured = measured[0]?.day;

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
		return { ...row, value, display: value.toLocaleString() };
	});

	return (
		<div className="space-y-4">
			<Attention accounts={accounts} status={status} health={health} />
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
			<div className="grid gap-4 md:grid-cols-2">
				<ColumnChart
					title="New accounts"
					isLoading={!isLoaded}
					columns={columns(countBetween(all.map((a) => a.createdAt)))}
					formatValue={(value) => plural(value, "account")}
				/>
				<ColumnChart
					title="Readers per day"
					isLoading={!recorded}
					note={readerNotes.join(" ") || undefined}
					columns={columns(readersBetween)}
					formatValue={(value) =>
						Number.isInteger(value)
							? plural(value, "reader")
							: `${value.toFixed(1)} readers a day`
					}
				/>
				<ColumnChart
					title="Books added"
					isLoading={!isLoaded}
					columns={columns(booksBetween)}
					formatValue={(value) => plural(value, "book")}
				/>
				<ColumnChart
					title={`File storage, in ${isBig ? "GB" : "MB"}`}
					isLoading={!health}
					note={
						firstMeasured === undefined
							? "Measured every morning. The first number comes tomorrow."
							: firstMeasured > since
								? `Measured every morning since ${utcDate(firstMeasured)}. Shaded days are unknown.`
								: "Measured every morning, covers included."
					}
					columns={columns(storedAt)}
					formatValue={(value) => formatStorage(value * unit)}
				/>
			</div>
			<p className="text-xs text-[var(--muted-2)]">
				Days start at midnight UTC, and today isn't over. New accounts and books
				leave out any deleted since.
			</p>
			<div className="grid gap-4 pt-2 md:grid-cols-3">
				<BarList
					title="Last time people read"
					isLoading={!isLoaded}
					rows={recency}
					empty="No accounts yet."
				/>
				<BarList
					title="Using the most storage"
					isLoading={!isLoaded}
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
					{actions ? (
						<div className="-my-2">
							<Feed entries={actions.page} />
						</div>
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
	const items: { text: string; search: AdminSearch }[] = [];
	const overdue = health ? overdueJobs(health) : [];
	if (overdue.length) {
		items.push({
			text: `A daily job hasn't finished: ${overdue.join(", ")}`,
			search: { tab: "settings" },
		});
	}
	const stuck = count((a) => a.stuckUploads > 0);
	if (stuck) {
		items.push({
			text: `${plural(stuck, "account")} with a book that never finished uploading`,
			search: { tab: "accounts", show: "stuck" },
		});
	}
	if (unknownPlans) {
		items.push({
			text: `Couldn't look up the plan of ${plural(unknownPlans, "account")}, who may be paying`,
			search: { tab: "accounts", show: "plan" },
		});
	}
	if (lostEmails) {
		items.push({
			text: `${plural(lostEmails, "account")} didn't get our last email`,
			search: { tab: "accounts", show: "email" },
		});
	}
	if (spam) {
		items.push({
			text: `${plural(spam, "account")} marked our last email as spam`,
			search: { tab: "accounts", show: "email" },
		});
	}
	if (status?.emailConfirmationRequired && unconfirmed) {
		items.push({
			text: `${plural(unconfirmed, "account")} can't sign in before confirming their email`,
			search: { tab: "accounts", show: "unconfirmed" },
		});
	}
	if (staleInvites) {
		items.push({
			text: `${plural(staleInvites, "invite")} ran out before being used`,
			search: { tab: "accounts", show: "expired" },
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
									Review
								</span>
							</Link>
						</li>
					))}
				</ul>
			)}
		</Card>
	);
};
