import { Link } from "@tanstack/react-router";
import { ConvexError } from "convex/values";
import { createContext, useContext, useState } from "react";
import type { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";

export const ADMIN_TABS = [
	{ key: "overview", label: "Overview" },
	{ key: "accounts", label: "Accounts" },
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
};

export type AccountList = { all: AdminAccount[]; isLoaded: boolean };
export type SiteStatus = (typeof api.adminPanel.siteStatus)["_returnType"];
export type ServiceHealth =
	(typeof api.adminPanel.serviceHealth)["_returnType"];
export type AdminEmail =
	(typeof api.adminPanel.listEmails)["_returnType"]["page"][number];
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
		{account.hasPaidSupporter ? <Badge>Supporter</Badge> : null}
		{account.isBillingUnknown ? (
			<Badge tone="danger">Plan unknown</Badge>
		) : null}
		{account.hasFreeSupporter ? <Badge>Free Supporter</Badge> : null}
		{account.isInvitePending ? <Badge tone="plain">Invited</Badge> : null}
	</>
);

export const AccountLink = ({
	account,
	className = "",
}: {
	account: AdminAccount;
	className?: string;
}) => (
	<Link
		to="/admin"
		search={{ tab: "accounts", account: account.id }}
		className={`break-all hover:underline ${className}`}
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
}: {
	label: string;
	options: readonly { key: Key; label: string }[];
	value: Key;
	onChange: (key: Key) => void;
}) => (
	<fieldset className="flex flex-wrap items-center gap-1">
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

const OUTCOMES: Record<AdminEmail["outcome"], [string, keyof typeof TONES]> = {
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
	return <Badge tone={tone}>{label}</Badge>;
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

// Every entry reads as a sentence with the account in it.
const ACTION_TEXT: Record<AdminAction["action"], [string, string]> = {
	invited: ["You invited", ""],
	inviteResent: ["You sent", "the invite again"],
	passwordLinkSent: ["You sent", "a password link"],
	confirmationSent: ["You sent", "a link to confirm their email"],
	suspended: ["You suspended", ""],
	unsuspended: ["You lifted the suspension of", ""],
	supporterGiven: ["You gave", "Supporter for free"],
	supporterRemoved: ["You removed free Supporter from", ""],
	signedOut: ["You signed", "out everywhere"],
	deleted: ["You deleted an account", ""],
	signupsOpened: ["You opened sign-ups", ""],
	signupsClosed: ["You closed sign-ups", ""],
};

export type FeedEntry = {
	id: string;
	time: number;
	before: string;
	after: string;
	accountId?: string;
};

export const actionEntry = (entry: AdminAction): FeedEntry => ({
	id: entry.id,
	time: entry.createdAt,
	before: ACTION_TEXT[entry.action][0],
	after: ACTION_TEXT[entry.action][1],
	accountId: entry.externalId,
});

/**
 * What was done here plus everyone who signed up themselves, newest first.
 * `since` is how far back the actions go, so that older sign-ups don't pile up
 * under actions that haven't been loaded yet.
 */
export const buildFeed = (
	actions: AdminAction[],
	accounts: AdminAccount[],
	since = 0,
): FeedEntry[] =>
	[
		...actions.map(actionEntry),
		...accounts
			.filter((account) => !account.wasInvited && account.createdAt >= since)
			.map((account) => ({
				id: `joined-${account.id}`,
				time: account.createdAt,
				before: "",
				after: "joined",
				accountId: account.id,
			})),
	].sort((a, b) => b.time - a.time);

export const Feed = ({
	entries,
	accounts,
}: {
	entries: FeedEntry[];
	accounts: AccountList;
}) => {
	const byId = new Map(accounts.all.map((account) => [account.id, account]));
	return (
		<ul className="divide-y divide-[var(--outline)] text-sm">
			{entries.map((entry) => {
				const account = entry.accountId ? byId.get(entry.accountId) : undefined;
				return (
					<li
						key={entry.id}
						className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5"
					>
						<span className="min-w-0">
							{entry.before}{" "}
							{account ? (
								<AccountLink account={account} className="font-medium" />
							) : entry.accountId ? (
								<span className="text-[var(--muted-2)]">
									{accounts.isLoaded ? "a deleted account" : "…"}
								</span>
							) : null}{" "}
							{entry.after}
						</span>
						<time
							className="shrink-0 text-xs text-[var(--muted-2)]"
							dateTime={new Date(entry.time).toISOString()}
						>
							{formatDateTime(entry.time)}
						</time>
					</li>
				);
			})}
		</ul>
	);
};
