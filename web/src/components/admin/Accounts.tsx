import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { AdminAccount } from "../../../convex/adminPanel";
import { toCsv } from "../../lib/csv";
import { formatStorage } from "../../lib/quotaErrors";
import { AccountMenu } from "./accountActions";
import { BulkActions } from "./BulkActions";
import {
	AccountBadges,
	AccountLink,
	type AccountList,
	type AdminSearch,
	Ago,
	Chips,
	emailProblemText,
	isInviteExpired,
	isNearlyFull,
	Meter,
	planName,
	plural,
	realName,
	storedShare,
} from "./shared";

const SHOWN_STEP = 50;

const FILTERS: {
	key: string;
	label: string;
	matches: (account: AdminAccount) => boolean;
}[] = [
	{ key: "all", label: "Everyone", matches: () => true },
	{ key: "invited", label: "Invited", matches: (a) => a.isInvitePending },
	{ key: "expired", label: "Expired invites", matches: isInviteExpired },
	{
		key: "unconfirmed",
		label: "Email not confirmed",
		matches: (a) => !a.emailConfirmed,
	},
	{
		key: "supporters",
		label: "Supporters",
		matches: (a) => a.plan === "supporter",
	},
	{ key: "suspended", label: "Suspended", matches: (a) => a.isSuspended },
	{
		key: "email",
		label: "Email problems",
		matches: (a) => Boolean(a.lastEmail?.isProblem),
	},
	{ key: "full", label: "Nearly full", matches: isNearlyFull },
	{
		key: "stuck",
		label: "Stuck uploads",
		matches: (a) => a.stuckUploads > 0,
	},
	{ key: "plan", label: "Plan unknown", matches: (a) => a.isBillingUnknown },
];

// Each column's first click puts the most interesting end on top.
const COLUMNS = [
	{
		key: "email",
		label: "Account",
		compare: (a: AdminAccount, b: AdminAccount) =>
			a.email.localeCompare(b.email),
	},
	{
		key: "plan",
		label: "Plan",
		compare: (a: AdminAccount, b: AdminAccount) =>
			planName(b).localeCompare(planName(a)) || a.email.localeCompare(b.email),
	},
	{
		key: "books",
		label: "Books",
		compare: (a: AdminAccount, b: AdminAccount) => b.bookCount - a.bookCount,
	},
	{
		key: "stored",
		label: "Stored",
		compare: (a: AdminAccount, b: AdminAccount) => b.usedBytes - a.usedBytes,
	},
	{
		key: "read",
		label: "Last read",
		compare: (a: AdminAccount, b: AdminAccount) =>
			(b.lastReadAt ?? 0) - (a.lastReadAt ?? 0),
	},
	{
		key: "joined",
		label: "Joined",
		compare: (a: AdminAccount, b: AdminAccount) => b.createdAt - a.createdAt,
	},
] as const;

const exportAccounts = (accounts: AdminAccount[]) => {
	const day = (time: number | null) =>
		time ? new Date(time).toISOString().slice(0, 10) : "";
	const csv = toCsv([
		[
			"Email",
			"Name",
			"Plan",
			"Suspended",
			"Email confirmed",
			"Books",
			"Stored bytes",
			"Last read",
			"Joined",
		],
		...accounts.map((a) => [
			a.email,
			realName(a) ?? "",
			a.plan,
			a.isSuspended ? "yes" : "no",
			a.emailConfirmed ? "yes" : "no",
			a.bookCount,
			a.usedBytes,
			day(a.lastReadAt),
			day(a.createdAt),
		]),
	]);
	const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `librium-accounts-${day(Date.now())}.csv`;
	link.click();
	URL.revokeObjectURL(url);
};

export const Accounts = ({
	accounts: { all, isLoaded },
	limitsOn,
	search,
}: {
	accounts: AccountList;
	limitsOn: boolean;
	search: AdminSearch;
}) => {
	const navigate = useNavigate();
	const { q = "", show = "all", reverse: isReversed = false } = search;
	const change = (next: Partial<AdminSearch>) =>
		void navigate({
			to: "/admin",
			search: { ...search, ...next },
			replace: true,
		});
	const [shownCount, setShownCount] = useState(SHOWN_STEP);
	const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
		new Set(),
	);

	const needle = q.trim().toLowerCase();
	const filter = FILTERS.find((f) => f.key === show) ?? FILTERS[0];
	const column =
		COLUMNS.find((c) => c.key === (search.sort ?? "joined")) ??
		COLUMNS[COLUMNS.length - 1];
	const matching = all
		.filter(
			(account) =>
				filter.matches(account) &&
				(account.email.toLowerCase().includes(needle) ||
					account.name.toLowerCase().includes(needle)),
		)
		.sort((a, b) => column.compare(a, b) * (isReversed ? -1 : 1));

	// Only what is on screen can be acted on: a filter must not leave hidden
	// accounts selected.
	const shown = matching.slice(0, shownCount);
	const selected = shown.filter((account) => selectedIds.has(account.id));
	const select = (ids: string[], isSelected: boolean) =>
		setSelectedIds((current) => {
			const next = new Set(current);
			for (const id of ids) {
				if (isSelected) {
					next.add(id);
				} else {
					next.delete(id);
				}
			}
			return next;
		});

	return (
		<section className="surface p-5" aria-label="Accounts">
			<div className="flex flex-wrap items-center gap-3">
				<input
					className="input h-9 w-full sm:w-[280px]"
					type="search"
					aria-label="Search accounts"
					placeholder="Search by email or name…"
					value={q}
					onChange={(event) => change({ q: event.target.value || undefined })}
				/>
				<select
					className="input h-9 w-auto py-1 text-sm md:hidden"
					aria-label="Sort by"
					value={column.key}
					onChange={(event) =>
						change({ sort: event.target.value, reverse: undefined })
					}
				>
					{COLUMNS.map((c) => (
						<option key={c.key} value={c.key}>
							{c.label}
						</option>
					))}
				</select>
				<button
					type="button"
					className="btn btn-ghost h-9 px-3 text-xs md:hidden"
					onClick={() => change({ reverse: !isReversed || undefined })}
				>
					<span className="sr-only">Reverse the order</span>
					<span aria-hidden="true">
						{(column.key === "email") !== isReversed ? "↑" : "↓"}
					</span>
				</button>
				<span
					className="sr-only text-sm text-[var(--muted-2)] md:not-sr-only"
					aria-live="polite"
				>
					{isLoaded ? plural(matching.length, "account") : "Loading…"}
				</span>
				<button
					type="button"
					className="btn btn-ghost ml-auto h-9 text-xs"
					disabled={!isLoaded || matching.length === 0}
					onClick={() => exportAccounts(matching)}
				>
					Export
				</button>
			</div>
			<div className="mt-3">
				<Chips
					label="Show"
					isOneRow
					options={FILTERS.map((f) => ({
						...f,
						count: isLoaded ? all.filter(f.matches).length : undefined,
					})).filter(
						// Only what would show someone.
						(f) =>
							["all", filter.key].includes(f.key) ||
							(f.count && (f.key !== "full" || limitsOn)),
					)}
					value={filter.key}
					onChange={(key) => change({ show: key === "all" ? undefined : key })}
				/>
			</div>
			{selected.length > 0 ? (
				<BulkActions
					selected={selected}
					onDone={() => setSelectedIds(new Set())}
				/>
			) : null}
			{isLoaded && matching.length === 0 ? (
				<p className="mt-4 text-sm text-[var(--muted-2)]">No accounts match.</p>
			) : (
				<table className="mt-3 w-full text-left text-sm md:[&_td:nth-child(2)]:w-[36%]">
					<thead className="hidden text-xs text-[var(--muted-2)] md:table-header-group">
						<tr>
							<th scope="col" className="w-8 py-2">
								<input
									type="checkbox"
									className="checkbox"
									aria-label="Select all shown"
									checked={shown.length > 0 && selected.length === shown.length}
									onChange={(event) =>
										select(
											shown.map((account) => account.id),
											event.target.checked,
										)
									}
								/>
							</th>
							{COLUMNS.map((c) => {
								const isSorted = c.key === column.key;
								// Text sorts up and numbers and dates sort down at first.
								const isUp = (c.key === "email") !== isReversed;
								return (
									<th
										key={c.key}
										scope="col"
										className="py-2 pr-4 font-medium"
										aria-sort={
											isSorted ? (isUp ? "ascending" : "descending") : "none"
										}
									>
										<button
											type="button"
											className={`hover:text-[var(--ink)] ${isSorted ? "text-[var(--ink)]" : ""}`}
											onClick={() =>
												change({
													sort: c.key,
													reverse: (isSorted && !isReversed) || undefined,
												})
											}
										>
											{c.label}
											<span aria-hidden="true">
												{isSorted ? (isUp ? " ↑" : " ↓") : ""}
											</span>
										</button>
									</th>
								);
							})}
							<th scope="col">
								<span className="sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{shown.map((account) => (
							<AccountTableRow
								key={account.id}
								account={account}
								limitsOn={limitsOn}
								from={search}
								isSelected={selectedIds.has(account.id)}
								onSelect={(isSelected) => select([account.id], isSelected)}
							/>
						))}
					</tbody>
				</table>
			)}
			{matching.length > shownCount ? (
				<button
					type="button"
					className="btn btn-ghost mt-3 text-xs"
					onClick={() => setShownCount(shownCount + SHOWN_STEP)}
				>
					Show more ({(matching.length - shownCount).toLocaleString()} left)
				</button>
			) : null}
		</section>
	);
};

const AccountTableRow = ({
	account,
	limitsOn,
	from,
	isSelected,
	onSelect,
}: {
	account: AdminAccount;
	limitsOn: boolean;
	from: AdminSearch;
	isSelected: boolean;
	onSelect: (isSelected: boolean) => void;
}) => {
	const problem = account.lastEmail && emailProblemText(account.lastEmail);
	const lastRead = account.lastReadAt ? (
		<Ago time={account.lastReadAt} />
	) : account.hasSignedIn ? (
		"Never"
	) : (
		"Never signed in"
	);
	const stored = account.usedBytes
		? `${formatStorage(account.usedBytes)}${limitsOn ? ` of ${formatStorage(account.limitBytes)}` : ""}`
		: "Nothing";
	const details = [
		realName(account),
		// Someone who never used their invite is already marked as invited.
		account.emailConfirmed || account.isInvitePending
			? null
			: "Email not confirmed",
	]
		.filter(Boolean)
		.join(" · ");
	const cell = "hidden py-3 pr-4 align-top md:table-cell";
	return (
		<tr className="border-t border-[var(--outline)]">
			<td className="w-8 py-3.5 align-top">
				<input
					type="checkbox"
					className="checkbox"
					aria-label={`Select ${account.email}`}
					checked={isSelected}
					onChange={(event) => onSelect(event.target.checked)}
				/>
			</td>
			<td className="py-3 pr-4 align-top">
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
					<AccountLink account={account} from={from} className="font-medium" />
					<AccountBadges account={account} />
				</div>
				{details ? (
					<div className="mt-0.5 text-xs text-[var(--muted-2)]">{details}</div>
				) : null}
				{problem ? (
					<div className="mt-1 text-xs text-[var(--danger)]">{problem}</div>
				) : null}
				{/* The other columns, for screens too narrow to hold them. */}
				<div className="mt-1 text-xs text-[var(--muted-2)] md:hidden">
					{planName(account)} · {plural(account.bookCount, "book")} · {stored}
					<br />
					Last read: {lastRead} · Joined: <Ago time={account.createdAt} />
				</div>
			</td>
			<td
				className={`${cell} whitespace-nowrap ${account.isBillingUnknown ? "text-[var(--danger)]" : account.plan === "supporter" ? "" : "text-[var(--muted-2)]"}`}
			>
				{planName(account)}
			</td>
			<td className={`${cell} tabular-nums`}>
				{account.bookCount.toLocaleString()}
			</td>
			<td className={`${cell} w-44`}>
				<div className="mb-1.5 whitespace-nowrap">{stored}</div>
				{limitsOn ? <Meter share={storedShare(account)} /> : null}
			</td>
			<td className={`${cell} whitespace-nowrap`}>{lastRead}</td>
			<td className={`${cell} whitespace-nowrap`}>
				<Ago time={account.createdAt} />
			</td>
			<td className="w-9 py-2 text-right align-top">
				<AccountMenu account={account} />
			</td>
		</tr>
	);
};
