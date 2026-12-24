import {
	useAction,
	useConvexAuth,
	useMutation,
	usePaginatedQuery,
	useQuery,
} from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { AdminAccount } from "../../convex/adminPanel";
import { useDismissable } from "../hooks/useDismissable";
import { authClient } from "../lib/auth-client";
import { formatStorage } from "../lib/quotaErrors";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { RequireAuth } from "./RequireAuth";

const PAGE_SIZE = 20;
const SHOWN_STEP = 50;
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

type Notice = { kind: "ok" | "error"; text: string };

const errorText = (err: unknown): string =>
	err instanceof ConvexError && typeof err.data === "string"
		? err.data
		: "Something went wrong. Nothing may have changed, so check and try again.";

const formatDate = (time: number): string =>
	new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });

const Message = ({ children }: { children: React.ReactNode }) => (
	<div className="surface mx-auto w-full max-w-md p-8 text-sm text-[var(--muted)]">
		{children}
	</div>
);

export const AdminPage = () => (
	<RequireAuth>
		<div className="min-h-screen px-4 py-10 sm:px-6">
			<AdminGate />
		</div>
	</RequireAuth>
);

const AdminGate = () => {
	const { isAuthenticated } = useConvexAuth();
	const access = useQuery(api.adminPanel.access);

	// RequireAuth also lets a known device in while the server is unreachable.
	if (!isAuthenticated || access === undefined) {
		return <Message>Connecting…</Message>;
	}
	if (access === "none") {
		return <Message>This page is only for the site owner.</Message>;
	}
	if (access === "unconfirmed") {
		return <ConfirmEmail />;
	}
	return <Dashboard />;
};

const ConfirmEmail = () => {
	const { data: session } = authClient.useSession();
	const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">(
		"idle",
	);
	const send = async () => {
		if (!session) {
			return;
		}
		setState("sending");
		const result = await authClient
			.sendVerificationEmail({
				email: session.user.email,
				callbackURL: `${window.location.origin}/admin`,
			})
			.catch(() => ({ error: true }));
		setState(result.error ? "failed" : "sent");
	};
	return (
		<Message>
			<h1 className="text-xl text-[var(--ink)]">Confirm your email first</h1>
			<p className="mt-2">
				The admin page only opens for a confirmed address. We'll send you a link
				that brings you back here.
			</p>
			<button
				type="button"
				className="btn btn-primary mt-5"
				disabled={state === "sending" || state === "sent"}
				onClick={() => void send()}
			>
				{state === "sent" ? "Link sent" : "Send the link"}
			</button>
			<p className="mt-3" role="status">
				{state === "sent" ? "Check your inbox, then open the link." : null}
				{state === "failed" ? "That didn't send. Try again." : null}
			</p>
		</Message>
	);
};

const Dashboard = () => {
	const [notice, setNotice] = useState<Notice | null>(null);
	const accounts = usePaginatedQuery(
		api.adminPanel.listAccounts,
		{},
		{ initialNumItems: PAGE_SIZE },
	);
	// Totals, search and sorting cover every account, so load them all. Small
	// pages keep each request far from Convex's read limits.
	const { status, loadMore } = accounts;
	useEffect(() => {
		if (status === "CanLoadMore") {
			loadMore(PAGE_SIZE);
		}
	}, [status, loadMore]);
	return (
		<div className="mx-auto w-full max-w-5xl">
			<h1 className="text-3xl">Admin</h1>
			<p
				role="status"
				className={`mt-2 min-h-5 text-sm ${
					notice?.kind === "error" ? "text-[var(--danger)]" : "text-[var(--ok)]"
				}`}
			>
				{notice?.text}
			</p>
			<Totals accounts={accounts} />
			<div className="mt-4 grid gap-4 md:grid-cols-2">
				<SiteSection setNotice={setNotice} />
				<InviteSection setNotice={setNotice} />
			</div>
			<AccountsSection accounts={accounts} setNotice={setNotice} />
		</div>
	);
};

type Accounts = {
	results: AdminAccount[];
	status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
};

const Totals = ({ accounts: { results, status } }: { accounts: Accounts }) => {
	const since = Date.now() - MONTH_MS;
	const sum = (pick: (account: AdminAccount) => number) =>
		results.reduce((total, account) => total + pick(account), 0);
	const totals: [string, string | number][] = [
		["Accounts", results.length],
		["Read in the last 30 days", sum((a) => +((a.lastReadAt ?? 0) > since))],
		["Books", sum((a) => a.bookCount)],
		["Stored", formatStorage(sum((a) => a.usedBytes))],
	];
	// Until every account is loaded these would be partial counts.
	const isKnown = status === "Exhausted";
	return (
		<dl className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
			{totals.map(([label, value]) => (
				<div key={label} className="surface flex flex-col-reverse px-5 py-4">
					<dt className="mt-1 text-xs text-[var(--muted-2)]">{label}</dt>
					<dd className="font-[family-name:var(--font-display)] text-2xl">
						{isKnown ? value : "–"}
					</dd>
				</div>
			))}
		</dl>
	);
};

type SectionProps = { setNotice: (notice: Notice | null) => void };

const SiteSection = ({ setNotice }: SectionProps) => {
	const status = useQuery(api.adminPanel.siteStatus);
	const setSignupsOpen = useMutation(api.adminPanel.setSignupsOpen);
	const [confirmOpen, setConfirmOpen] = useState(false);

	const change = async (open: boolean) => {
		setConfirmOpen(false);
		setNotice(null);
		try {
			await setSignupsOpen({ open });
			setNotice({
				kind: "ok",
				text: open ? "Sign-ups are open." : "Sign-ups are closed.",
			});
		} catch (err) {
			setNotice({ kind: "error", text: errorText(err) });
		}
	};

	// Not a block: with friends signing up for an evening these may be fine.
	const warnings = status
		? [
				status.payments !== "live" && status.storageLimitsOn
					? "People who fill their free storage can't pay for more, because payments aren't live."
					: null,
				status.emailConfirmationRequired
					? null
					: "Anyone can sign up with an email address that isn't theirs, because confirming it isn't required.",
			].filter((text) => text !== null)
		: [];

	const facts: [string, string][] = status
		? [
				[
					"Payments",
					{ off: "Not set up", test: "Test mode", live: "Live" }[
						status.payments
					],
				],
				["Storage limits", status.storageLimitsOn ? "On" : "Off"],
				[
					"Email confirmation",
					status.emailConfirmationRequired ? "Required" : "Not required",
				],
				["Outgoing email", status.emailConfigured ? "Set up" : "Not set up"],
				["Bounce reports", status.bounceReportsOn ? "On" : "Not set up"],
			]
		: [];

	return (
		<section className="surface p-5" aria-label="Site">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="text-lg">
						{status
							? `Sign-ups are ${status.signupsOpen ? "open" : "closed"}`
							: "Sign-ups"}
					</h2>
					<p className="mt-1 text-sm text-[var(--muted-2)]">
						{status?.signupsOpen
							? "Anyone can make an account."
							: "Only people you invite can get an account."}
					</p>
				</div>
				<button
					type="button"
					className="btn btn-ghost text-xs"
					disabled={!status}
					onClick={() => {
						if (status?.signupsOpen) {
							void change(false);
						} else {
							setConfirmOpen(true);
						}
					}}
				>
					{status?.signupsOpen ? "Close sign-ups" : "Open sign-ups"}
				</button>
			</div>
			<dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-[var(--outline)] pt-4 text-sm">
				{facts.map(([label, value]) => (
					<div key={label}>
						<dt className="text-xs text-[var(--muted-2)]">{label}</dt>
						<dd className="mt-0.5">{value}</dd>
					</div>
				))}
			</dl>
			{confirmOpen ? (
				<ConfirmDialog
					title="Open sign-ups?"
					message={[
						"Anyone will be able to make an account.",
						...warnings,
					].join(" ")}
					confirmLabel="Open sign-ups"
					onConfirm={() => void change(true)}
					onCancel={() => setConfirmOpen(false)}
				/>
			) : null}
		</section>
	);
};

const InviteSection = ({ setNotice }: SectionProps) => {
	const invite = useAction(api.adminPanel.inviteAccount);
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [isSending, setIsSending] = useState(false);

	const submit = async () => {
		setNotice(null);
		setIsSending(true);
		try {
			const { emailSent } = await invite({ email, name });
			setNotice({
				kind: emailSent ? "ok" : "error",
				text: emailSent
					? `Invited ${email.trim()}. The link in their email works for 7 days.`
					: `Made an account for ${email.trim()}, but email isn't set up, so no link was sent.`,
			});
			setName("");
			setEmail("");
		} catch (err) {
			setNotice({ kind: "error", text: errorText(err) });
		} finally {
			setIsSending(false);
		}
	};

	return (
		<section className="surface p-5" aria-label="Invite">
			<h2 className="text-lg">Invite someone</h2>
			<p className="mt-1 text-sm text-[var(--muted-2)]">
				They get an email with a link to choose a password. This works while
				sign-ups are closed.
			</p>
			<form
				className="mt-4 flex flex-col gap-2"
				autoComplete="off"
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<input
					className="input"
					aria-label="Their name"
					placeholder="Name (optional)"
					value={name}
					onChange={(event) => setName(event.target.value)}
				/>
				<input
					className="input"
					type="email"
					required
					aria-label="Their email"
					placeholder="Email"
					value={email}
					onChange={(event) => setEmail(event.target.value)}
				/>
				<button
					type="submit"
					className="btn btn-primary self-end"
					disabled={isSending || !email.trim()}
				>
					{isSending ? "Inviting…" : "Invite"}
				</button>
			</form>
		</section>
	);
};

const FILTERS: {
	key: string;
	label: string;
	matches: (account: AdminAccount) => boolean;
}[] = [
	{ key: "all", label: "Everyone", matches: () => true },
	{
		key: "invited",
		label: "Invited",
		matches: (account) => account.isInvitePending,
	},
	{
		key: "supporters",
		label: "Supporters",
		matches: (account) => account.plan === "supporter",
	},
	{
		key: "suspended",
		label: "Suspended",
		matches: (account) => account.isSuspended,
	},
	{
		key: "email",
		label: "Email problems",
		matches: (account) => Boolean(account.lastEmail?.problem),
	},
];

const SORTS: {
	key: string;
	label: string;
	compare: (a: AdminAccount, b: AdminAccount) => number;
}[] = [
	{
		key: "newest",
		label: "Newest",
		compare: (a, b) => b.createdAt - a.createdAt,
	},
	{
		key: "lastRead",
		label: "Last read",
		compare: (a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0),
	},
	{
		key: "storage",
		label: "Most stored",
		compare: (a, b) => b.usedBytes - a.usedBytes,
	},
	{
		key: "email",
		label: "Email",
		compare: (a, b) => a.email.localeCompare(b.email),
	},
];

const Chips = ({
	label,
	options,
	value,
	onChange,
}: {
	label: string;
	options: { key: string; label: string }[];
	value: string;
	onChange: (key: string) => void;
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

const AccountsSection = ({
	accounts: { results, status },
	setNotice,
}: SectionProps & { accounts: Accounts }) => {
	const [search, setSearch] = useState("");
	const [filterKey, setFilterKey] = useState("all");
	const [sortKey, setSortKey] = useState("newest");
	const [shownCount, setShownCount] = useState(SHOWN_STEP);

	const needle = search.trim().toLowerCase();
	const filter = FILTERS.find((f) => f.key === filterKey) ?? FILTERS[0];
	const sort = SORTS.find((s) => s.key === sortKey) ?? SORTS[0];
	const matching = results
		.filter(
			(account) =>
				filter.matches(account) &&
				(account.email.toLowerCase().includes(needle) ||
					account.name.toLowerCase().includes(needle)),
		)
		.sort(sort.compare);
	const isLoaded = status === "Exhausted";

	return (
		<section className="surface mt-4 p-5" aria-label="Accounts">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<h2 className="text-lg">Accounts</h2>
				<input
					className="input h-9 w-full sm:w-[260px]"
					type="search"
					aria-label="Search accounts"
					placeholder="Search by email or name…"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
				/>
			</div>
			<div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
				<Chips
					label="Show"
					options={FILTERS}
					value={filterKey}
					onChange={setFilterKey}
				/>
				<Chips
					label="Sort by"
					options={SORTS}
					value={sortKey}
					onChange={setSortKey}
				/>
			</div>
			{!isLoaded || matching.length === 0 ? (
				<p className="mt-4 text-sm text-[var(--muted-2)]">
					{isLoaded ? "No accounts match." : "Loading accounts…"}
				</p>
			) : null}
			<ul className="mt-2 divide-y divide-[var(--outline)]">
				{matching.slice(0, shownCount).map((account) => (
					<AccountItem
						key={account.id}
						account={account}
						setNotice={setNotice}
					/>
				))}
			</ul>
			{matching.length > shownCount ? (
				<button
					type="button"
					className="btn btn-ghost mt-3 text-xs"
					onClick={() => setShownCount(shownCount + SHOWN_STEP)}
				>
					Show more ({matching.length - shownCount} left)
				</button>
			) : null}
		</section>
	);
};

const EMAIL_NAMES = {
	invite: "invite",
	reset: "password",
	verify: "confirmation",
};

const emailProblemText = ({ lastEmail }: AdminAccount): string | null => {
	if (!lastEmail?.problem) {
		return null;
	}
	const email = `${EMAIL_NAMES[lastEmail.kind]} email from ${formatDate(lastEmail.sentAt)}`;
	return {
		bounced: `The ${email} bounced. The address may be wrong.`,
		failed: `The ${email} couldn't be sent.`,
		spam: `They marked the ${email} as spam.`,
	}[lastEmail.problem];
};

const Badge = ({
	children,
	danger,
}: {
	children: React.ReactNode;
	danger?: boolean;
}) => (
	<span
		className={`rounded-full border border-[color-mix(in_srgb,currentColor_35%,transparent)] px-2 py-px text-[11px] ${danger ? "text-[var(--danger)]" : "text-[var(--accent)]"}`}
	>
		{children}
	</span>
);

type Dialog = "link" | "delete" | "removeFree" | "suspend";

const AccountItem = ({
	account,
	setNotice,
}: SectionProps & { account: AdminAccount }) => {
	const sendPasswordLink = useAction(api.adminPanel.sendPasswordLink);
	const deleteAccount = useAction(api.adminPanel.deleteAccount);
	const setFreeSupporter = useMutation(api.adminPanel.setFreeSupporter);
	const setSuspended = useMutation(api.adminPanel.setSuspended);
	const [dialog, setDialog] = useState<Dialog | null>(null);
	const [isBusy, setIsBusy] = useState(false);
	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);
	useDismissable(menuRef, isMenuOpen, () => setIsMenuOpen(false));

	const openDialog = (next: Dialog) => {
		setIsMenuOpen(false);
		setDialog(next);
	};

	const run = async (work: () => Promise<Notice>) => {
		setDialog(null);
		setNotice(null);
		setIsBusy(true);
		try {
			setNotice(await work());
		} catch (err) {
			setNotice({ kind: "error", text: errorText(err) });
		} finally {
			setIsBusy(false);
		}
	};

	const usedPercent =
		account.limitBytes > 0
			? Math.min(100, (account.usedBytes / account.limitBytes) * 100)
			: 0;
	const emailProblem = emailProblemText(account);
	const facts = [
		`Joined ${formatDate(account.createdAt)}`,
		!account.hasSignedIn
			? "Hasn't signed in yet"
			: account.lastReadAt
				? `Last read ${formatDate(account.lastReadAt)}`
				: "Hasn't read anything yet",
		account.emailConfirmed ? null : "Email not confirmed",
		account.isInvitePending && account.lastEmail && !emailProblem
			? `Invite ${account.lastEmail.isDelivered ? "delivered" : "sent"} ${formatDate(account.lastEmail.sentAt)}`
			: null,
	].filter((fact) => fact !== null);

	return (
		<li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 py-3.5 md:grid-cols-[minmax(0,1fr)_5rem_11rem_auto]">
			<div className="min-w-0">
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
					<span className="break-all font-medium">{account.email}</span>
					{/* Without a name, the start of the address was saved as one. */}
					{account.name && account.name !== account.email.split("@")[0] ? (
						<span className="text-sm text-[var(--muted)]">{account.name}</span>
					) : null}
					{account.isAdmin ? <Badge>You</Badge> : null}
					{account.isSuspended ? <Badge danger>Suspended</Badge> : null}
					{account.hasPaidSupporter ? <Badge>Supporter</Badge> : null}
					{account.hasFreeSupporter ? <Badge>Free Supporter</Badge> : null}
				</div>
				<div className="mt-1 text-xs text-[var(--muted-2)]">
					{facts.join(" · ")}
				</div>
				{emailProblem ? (
					<div className="mt-1 text-xs text-[var(--danger)]">
						{emailProblem}
					</div>
				) : null}
			</div>
			<div className="relative md:order-last" ref={menuRef}>
				<button
					type="button"
					className="icon-btn"
					aria-expanded={isMenuOpen}
					disabled={isBusy}
					onClick={() => setIsMenuOpen((open) => !open)}
				>
					<span className="sr-only">Actions for {account.email}</span>
					<Icon name="dots-vertical" />
				</button>
				{isMenuOpen ? (
					<div className="menu absolute top-full right-0 z-20 mt-1">
						<button
							type="button"
							className="menu-item"
							onClick={() => openDialog("link")}
						>
							{account.isInvitePending
								? "Send invite again…"
								: "Send password link…"}
						</button>
						{account.hasFreeSupporter ? (
							<button
								type="button"
								className="menu-item"
								onClick={() => openDialog("removeFree")}
							>
								Remove free Supporter…
							</button>
						) : (
							<button
								type="button"
								className="menu-item"
								onClick={() => {
									setIsMenuOpen(false);
									void run(async () => {
										await setFreeSupporter({
											email: account.email,
											free: true,
										});
										return {
											kind: "ok",
											text: `${account.email} is now a Supporter for free.`,
										};
									});
								}}
							>
								Give free Supporter
							</button>
						)}
						{account.isAdmin ? null : (
							<>
								{account.isSuspended ? (
									<button
										type="button"
										className="menu-item"
										onClick={() => {
											setIsMenuOpen(false);
											void run(async () => {
												await setSuspended({
													email: account.email,
													suspended: false,
												});
												return {
													kind: "ok",
													text: `${account.email} can sign in again.`,
												};
											});
										}}
									>
										Lift suspension
									</button>
								) : (
									<button
										type="button"
										className="menu-item is-danger"
										onClick={() => openDialog("suspend")}
									>
										Suspend account…
									</button>
								)}
								<button
									type="button"
									className="menu-item is-danger"
									onClick={() => openDialog("delete")}
								>
									Delete account…
								</button>
							</>
						)}
					</div>
				) : null}
			</div>
			<div className="col-span-2 flex items-center gap-4 text-xs text-[var(--muted-2)] md:contents">
				<span className="whitespace-nowrap md:text-right">
					{account.bookCount} {account.bookCount === 1 ? "book" : "books"}
				</span>
				<div className="min-w-0 flex-1">
					<div className="whitespace-nowrap">
						{account.usedBytes === 0
							? "Nothing stored"
							: `${formatStorage(account.usedBytes)} of ${formatStorage(account.limitBytes)}`}
					</div>
					<div className="mt-1.5 h-1 overflow-hidden rounded bg-[var(--surface-3)]">
						<div
							className="h-full rounded bg-[var(--accent)]"
							style={{ width: `${usedPercent}%` }}
						/>
					</div>
				</div>
			</div>
			{dialog === "link" ? (
				<ConfirmDialog
					title={
						account.isInvitePending
							? "Send the invite again?"
							: "Send a password link?"
					}
					message={
						account.isInvitePending
							? `${account.email} hasn't chosen a password yet. They'll get the invite email again, with a new link that works for 7 days.`
							: `${account.email} will get an email with a link to choose a new password. Their current password keeps working until they do.`
					}
					confirmLabel={account.isInvitePending ? "Send invite" : "Send link"}
					onCancel={() => setDialog(null)}
					onConfirm={() =>
						void run(async () => {
							const { emailSent } = await sendPasswordLink({
								email: account.email,
							});
							return emailSent
								? {
										kind: "ok",
										text: account.isInvitePending
											? `Sent the invite to ${account.email} again.`
											: `Sent a password link to ${account.email}.`,
									}
								: {
										kind: "error",
										text: "Email isn't set up, so nothing was sent.",
									};
						})
					}
				/>
			) : null}
			{dialog === "removeFree" ? (
				<ConfirmDialog
					title="Remove free Supporter?"
					message={
						account.hasPaidSupporter
							? `${account.email} also has a subscription, so they stay a Supporter through that.`
							: `${account.email} goes back to the free plan. Their books all stay, but they can't add more while they're over its limit.`
					}
					confirmLabel="Remove"
					onCancel={() => setDialog(null)}
					onConfirm={() =>
						void run(async () => {
							await setFreeSupporter({ email: account.email, free: false });
							return {
								kind: "ok",
								text: `Removed free Supporter from ${account.email}.`,
							};
						})
					}
				/>
			) : null}
			{dialog === "suspend" ? (
				<ConfirmDialog
					title="Suspend this account?"
					message={`${account.email} is signed out and can't sign in, add books or sync until you lift it. Nothing is deleted.${
						account.hasPaidSupporter
							? " Their subscription keeps charging them, so cancel it in Polar too."
							: ""
					}`}
					confirmLabel="Suspend"
					danger
					onCancel={() => setDialog(null)}
					onConfirm={() =>
						void run(async () => {
							await setSuspended({ email: account.email, suspended: true });
							return { kind: "ok", text: `Suspended ${account.email}.` };
						})
					}
				/>
			) : null}
			{dialog === "delete" ? (
				<ConfirmDialog
					title="Delete this account?"
					message={`This permanently deletes ${account.email}, their ${account.bookCount} ${account.bookCount === 1 ? "book" : "books"} and all reading progress. It can't be undone.${
						account.hasPaidSupporter
							? " Their subscription is not cancelled, so cancel it in Polar first."
							: ""
					}`}
					confirmLabel="Delete account"
					danger
					requireText={account.email}
					onCancel={() => setDialog(null)}
					onConfirm={() =>
						void run(async () => {
							await deleteAccount({ email: account.email });
							return { kind: "ok", text: `Deleted ${account.email}.` };
						})
					}
				/>
			) : null}
		</li>
	);
};
