import { Link } from "@tanstack/react-router";
import { ConvexError } from "convex/values";
import { createContext, useContext, useState } from "react";
import type { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { Icon } from "../Icon";

export const ADMIN_TABS = [
	{ key: "overview", label: "Overview" },
	{ key: "accounts", label: "Accounts" },
	{ key: "storage", label: "Storage" },
	{ key: "emails", label: "Emails" },
	{ key: "activity", label: "Activity" },
	{ key: "settings", label: "Settings" },
] as const;

export type AdminTab = (typeof ADMIN_TABS)[number]["key"];

export const isAdminTab = (value: unknown): value is AdminTab =>
	ADMIN_TABS.some((tab) => tab.key === value);

// Lives in the address, so Back works and a view can be bookmarked.
export type AdminSearch = {
	tab?: AdminTab;
	// Accounts: which filter. See FILTERS in Accounts.tsx.
	show?: string;
	// Accounts: the one account to show.
	account?: string;
	// Accounts: what is searched for and how it is sorted. Kept while looking at
	// one account, so going back finds the same list.
	q?: string;
	sort?: string;
	reverse?: boolean;
};

export type AccountList = { all: AdminAccount[]; isLoaded: boolean };
export type SiteStatus = (typeof api.adminPanel.siteStatus)["_returnType"];
export type ServiceHealth =
	(typeof api.adminPanel.serviceHealth)["_returnType"];
export type AdminEmail = Omit<
	(typeof api.adminPanel.listEmails)["_returnType"]["page"][number],
	"email"
>;
export type AdminAction =
	(typeof api.adminPanel.listActions)["_returnType"]["page"][number];

export const DAY_MS = 24 * 60 * 60 * 1000;

export const formatDate = (time: number): string =>
	new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });

export const formatDateTime = (time: number): string =>
	new Date(time).toLocaleString(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	});

const startOfDay = (time: number): number =>
	new Date(time).setHours(0, 0, 0, 0);

/** Whole calendar days before today, by this device's clock. */
const daysAgo = (time: number): number =>
	Math.round((startOfDay(Date.now()) - startOfDay(time)) / DAY_MS);

const isThisYear = (time: number): boolean =>
	new Date(time).getFullYear() === new Date().getFullYear();

/** Short enough to scan down a list: "5 min ago", "Yesterday", "Dec 3". */
export const formatAgo = (time: number): string => {
	const minutes = Math.floor((Date.now() - time) / 60_000);
	if (minutes < 1) {
		return "Just now";
	}
	if (minutes < 60) {
		return `${minutes} min ago`;
	}
	const days = daysAgo(time);
	if (days === 0) {
		return `${Math.floor(minutes / 60)} h ago`;
	}
	if (days === 1) {
		return "Yesterday";
	}
	if (days < 7) {
		return `${days} days ago`;
	}
	return isThisYear(time)
		? new Date(time).toLocaleDateString(undefined, {
				month: "short",
				day: "numeric",
			})
		: formatDate(time);
};

const dayHeading = (time: number): string => {
	const days = daysAgo(time);
	if (days < 2) {
		return days === 1 ? "Yesterday" : "Today";
	}
	return new Date(time).toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		year: isThisYear(time) ? undefined : "numeric",
	});
};

export const plural = (count: number, word: string): string =>
	`${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

/** Someone left nameless is saved with the start of their address as a name. */
export const realName = (account: AdminAccount): string | null =>
	account.name && account.name !== account.email.split("@")[0]
		? account.name
		: null;

// ── Messages about what just happened ────────────────────────────────────

export type Notice = { kind: "ok" | "error"; text: string };

export const NoticeContext = createContext<(notice: Notice | null) => void>(
	() => {},
);

export const errorText = (err: unknown): string =>
	err instanceof ConvexError && typeof err.data === "string"
		? err.data
		: "Something went wrong. Nothing may have changed, so check and try again.";

/** Runs one admin action at a time and reports how it went. */
export const useRun = () => {
	const setNotice = useContext(NoticeContext);
	const [isBusy, setIsBusy] = useState(false);
	const run = async (work: () => Promise<string | Notice>) => {
		setNotice(null);
		setIsBusy(true);
		try {
			const result = await work();
			setNotice(
				typeof result === "string" ? { kind: "ok", text: result } : result,
			);
			return true;
		} catch (err) {
			setNotice({ kind: "error", text: errorText(err) });
			return false;
		} finally {
			setIsBusy(false);
		}
	};
	return { run, isBusy };
};

// ── Small pieces ─────────────────────────────────────────────────────────

export const Card = ({
	title,
	aside,
	children,
	className = "",
}: {
	title: string;
	aside?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
}) => (
	<section className={`surface min-w-0 p-5 ${className}`} aria-label={title}>
		<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
			<h2 className="text-lg">{title}</h2>
			{aside}
		</div>
		{children}
	</section>
);

export const Quiet = ({ children }: { children: React.ReactNode }) => (
	<p className="text-sm text-[var(--muted-2)]">{children}</p>
);

const TONES = {
	plain: "text-[var(--muted-2)]",
	accent: "text-[var(--accent)]",
	ok: "text-[var(--ok)]",
	danger: "text-[var(--danger)]",
};

export const Badge = ({
	children,
	tone = "accent",
}: {
	children: React.ReactNode;
	tone?: keyof typeof TONES;
}) => (
	<span
		className={`inline-block whitespace-nowrap rounded-full border border-[color-mix(in_srgb,currentColor_35%,transparent)] px-2 py-px text-[11px] ${TONES[tone]}`}
	>
		{children}
	</span>
);

export const AccountBadges = ({ account }: { account: AdminAccount }) => (
	<>
		{account.isAdmin ? <Badge>You</Badge> : null}
		{account.isSuspended ? <Badge tone="danger">Suspended</Badge> : null}
		{account.isInvitePending ? <Badge tone="plain">Invited</Badge> : null}
	</>
);

export const planName = (account: AdminAccount): string =>
	account.isBillingUnknown
		? "Unknown"
		: account.hasPaidSupporter
			? "Supporter"
			: account.hasFreeSupporter
				? "Free Supporter"
				: "Free";

/** A moment ago in words, with the exact time on hover. */
export const Ago = ({
	time,
	className,
}: {
	time: number;
	className?: string;
}) => (
	<time
		className={className}
		dateTime={new Date(time).toISOString()}
		title={formatDateTime(time)}
	>
		{formatAgo(time)}
	</time>
);

/** Good news and plain facts stay quiet, so that a problem stands out. */
export const State = ({
	tone,
	children,
}: {
	tone: "ok" | "plain" | "danger";
	children: React.ReactNode;
}) =>
	tone === "danger" ? (
		<Badge tone="danger">{children}</Badge>
	) : (
		<span className="inline-flex items-baseline gap-1.5 whitespace-nowrap text-xs text-[var(--muted-2)]">
			{tone === "ok" ? (
				<span className="self-center text-[var(--ok)]">
					<Icon name="check" size={13} />
				</span>
			) : null}
			{children}
		</span>
	);

/** A long list, newest first, with each day named once. */
export const ByDay = <Entry extends { id: string }>({
	entries,
	timeOf,
	children,
}: {
	entries: Entry[];
	timeOf: (entry: Entry) => number;
	children: (entry: Entry) => React.ReactNode;
}) => {
	const days: { heading: string; entries: Entry[] }[] = [];
	for (const entry of entries) {
		const heading = dayHeading(timeOf(entry));
		const last = days[days.length - 1];
		if (last?.heading === heading) {
			last.entries.push(entry);
		} else {
			days.push({ heading, entries: [entry] });
		}
	}
	return (
		<div className="-my-2 divide-y divide-[var(--outline)]">
			{days.map((day) => (
				<section
					key={day.entries[0].id}
					className="py-2 md:grid md:grid-cols-[9rem_minmax(0,1fr)]"
				>
					<h3 className="pt-2 pb-1 font-[family-name:var(--font-body)] text-xs font-medium leading-5 text-[var(--muted-2)] md:pb-2">
						{day.heading}
					</h3>
					<ul className="text-sm">
						{day.entries.map((entry) => (
							<li key={entry.id}>{children(entry)}</li>
						))}
					</ul>
				</section>
			))}
		</div>
	);
};

export const TimeOfDay = ({ time }: { time: number }) => (
	<time
		className="whitespace-nowrap text-xs tabular-nums text-[var(--muted-2)]"
		dateTime={new Date(time).toISOString()}
		title={formatDateTime(time)}
	>
		{new Date(time).toLocaleTimeString(undefined, { timeStyle: "short" })}
	</time>
);

export const AccountLink = ({
	account,
	className = "",
	from,
}: {
	account: Pick<AdminAccount, "id" | "email">;
	className?: string;
	// The list to come back to.
	from?: AdminSearch;
}) => (
	<Link
		to="/admin"
		search={{ ...from, tab: "accounts", account: account.id }}
		className={`[overflow-wrap:anywhere] hover:underline ${className}`}
	>
		{account.email}
	</Link>
);

export const Meter = ({ share }: { share: number }) => (
	<div className="h-1 overflow-hidden rounded bg-[var(--surface-3)]">
		<div
			className={`h-full rounded ${share >= 0.9 ? "bg-[var(--danger)]" : "bg-[var(--chart)]"}`}
			style={{ width: `${Math.min(100, share * 100)}%` }}
		/>
	</div>
);

/** How full an account is. No allowance at all counts as full once used. */
export const storedShare = (account: AdminAccount): number =>
	account.limitBytes > 0
		? account.usedBytes / account.limitBytes
		: account.usedBytes > 0
			? 1
			: 0;

export const isNearlyFull = (account: AdminAccount): boolean =>
	storedShare(account) >= 0.9;

const INVITE_LIFE_MS = 7 * DAY_MS;

/** Invited, never chose a password, and the last link has run out. */
export const isInviteExpired = (account: AdminAccount): boolean =>
	account.isInvitePending &&
	(account.lastEmail?.sentAt ?? account.createdAt) <
		Date.now() - INVITE_LIFE_MS;

export const Chips = <Key extends string>({
	label,
	options,
	value,
	onChange,
	isOneRow = false,
}: {
	label: string;
	// On a phone, scrolls sideways instead of wrapping.
	isOneRow?: boolean;
	options: readonly { key: Key; label: string; count?: number }[];
	value: Key;
	onChange: (key: Key) => void;
}) => (
	<fieldset
		className={`flex min-w-0 items-center gap-1 ${isOneRow ? "-mx-5 overflow-x-auto px-5 md:mx-0 md:flex-wrap md:px-0 [&>button]:shrink-0" : "flex-wrap"}`}
	>
		<legend className="sr-only">{label}</legend>
		{options.map((option) => (
			<button
				type="button"
				key={option.key}
				className={`chip ${value === option.key ? "is-active" : ""}`}
				aria-pressed={value === option.key}
				onClick={() => onChange(option.key)}
			>
				{option.label}
				{option.count === undefined ? null : (
					<span className="ml-1.5 font-normal tabular-nums opacity-70">
						{option.count.toLocaleString()}
					</span>
				)}
			</button>
		))}
	</fieldset>
);

const EMAIL_NAMES = {
	invite: "Invite",
	reset: "Password link",
	verify: "Email confirmation",
	test: "Test",
};

export const emailName = (email: AdminEmail): string => EMAIL_NAMES[email.kind];

const OUTCOMES: Record<
	AdminEmail["outcome"],
	[string, "ok" | "plain" | "danger"]
> = {
	queued: ["Queued", "plain"],
	sent: ["Sent", "plain"],
	delayed: ["Delayed", "plain"],
	delivered: ["Delivered", "ok"],
	bounced: ["Bounced", "danger"],
	failed: ["Not sent", "danger"],
	spam: ["Marked as spam", "danger"],
	unknown: ["Unknown", "plain"],
};

export const EmailOutcome = ({ email }: { email: AdminEmail }) => {
	const [label, tone] = OUTCOMES[email.outcome];
	return <State tone={tone}>{label}</State>;
};

export const emailProblemText = (email: AdminEmail): string | null => {
	const name = `${emailName(email)} email from ${formatDate(email.sentAt)}`;
	const reason = email.reason ? ` Reason given: ${email.reason}` : "";
	switch (email.outcome) {
		case "bounced":
			return `${name} bounced. The address may be wrong.${reason}`;
		case "failed":
			return `${name} couldn't be sent.${reason}`;
		case "spam":
			return `${name} arrived, but was marked as spam.`;
		default:
			return null;
	}
};

// As a sentence with the account in the middle, and on its own page without.
const ACTION_TEXT: Record<AdminAction["action"], [string, string, string]> = {
	joined: ["", "joined", "Joined"],
	invited: ["You invited", "", "Invited"],
	inviteResent: ["You sent", "the invite again", "Sent the invite again"],
	passwordLinkSent: ["You sent", "a password link", "Sent a password link"],
	confirmationSent: [
		"You sent",
		"a link to confirm their email",
		"Sent a link to confirm their email",
	],
	suspended: ["You suspended", "", "Suspended"],
	unsuspended: ["You lifted the suspension of", "", "Lifted the suspension"],
	supporterGiven: ["You gave", "Supporter for free", "Gave free Supporter"],
	supporterRemoved: [
		"You removed free Supporter from",
		"",
		"Removed free Supporter",
	],
	signedOut: ["You signed", "out everywhere", "Signed out everywhere"],
	twoStepOff: [
		"You turned off two-step sign-in for",
		"",
		"Turned off two-step sign-in",
	],
	deleted: ["You deleted an account", "", ""],
	signupsOpened: ["You opened sign-ups", "", ""],
	signupsClosed: ["You closed sign-ups", "", ""],
	limitsChanged: ["You changed the storage limits", "", ""],
	accountLimitSet: [
		"You gave",
		"their own storage limit",
		"Set their own storage limit",
	],
	accountLimitCleared: [
		"You put",
		"back on their plan's storage limit",
		"Put back on the plan's storage limit",
	],
};

export const ActionText = ({ entry }: { entry: AdminAction }) => {
	const [before, after] = ACTION_TEXT[entry.action];
	return (
		<>
			{before}{" "}
			{entry.externalId ? (
				entry.email ? (
					<AccountLink
						account={{ id: entry.externalId, email: entry.email }}
						className="font-medium"
					/>
				) : (
					<span className="text-[var(--muted-2)]">a deleted account</span>
				)
			) : null}{" "}
			{after}
		</>
	);
};

/** On the account's own page, which already says whose it is. */
export const ownActionText = (action: AdminAction["action"]): string =>
	ACTION_TEXT[action][2];

/** A short list of things that happened, each with how long ago. */
export const Recent = ({
	rows,
}: {
	rows: { key: string; what: React.ReactNode; time: number }[];
}) => (
	<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
		{rows.map((row) => (
			<li
				key={row.key}
				className="flex items-baseline justify-between gap-4 py-2.5"
			>
				<span className="min-w-0">{row.what}</span>
				<Ago
					time={row.time}
					className="shrink-0 text-xs text-[var(--muted-2)]"
				/>
			</li>
		))}
	</ul>
);
