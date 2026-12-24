import {
	useAction,
	useConvexAuth,
	useMutation,
	usePaginatedQuery,
	useQuery,
} from "convex/react";
import { ConvexError } from "convex/values";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import type { AdminAccount } from "../../convex/adminPanel";
import { authClient } from "../lib/auth-client";
import { formatStorage } from "../lib/quotaErrors";
import { ConfirmDialog } from "./ConfirmDialog";
import { RequireAuth } from "./RequireAuth";

const PAGE_SIZE = 20;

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
	return (
		<div className="mx-auto w-full max-w-4xl">
			<h1 className="text-3xl">Admin</h1>
			<p
				role="status"
				className={`mt-2 min-h-5 text-sm ${
					notice?.kind === "error" ? "text-[var(--danger)]" : "text-[var(--ok)]"
				}`}
			>
				{notice?.text}
			</p>
			<SiteSection setNotice={setNotice} />
			<InviteSection setNotice={setNotice} />
			<AccountsSection setNotice={setNotice} />
		</div>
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
			]
		: [];

	return (
		<section className="surface mt-4 p-5" aria-label="Site">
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
			<dl className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--outline)] pt-4 text-sm sm:grid-cols-4">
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
		<section className="surface mt-4 p-5" aria-label="Invite">
			<h2 className="text-lg">Invite someone</h2>
			<p className="mt-1 text-sm text-[var(--muted-2)]">
				They get an email with a link to choose a password. This works while
				sign-ups are closed.
			</p>
			<form
				className="mt-4 flex flex-col gap-2 sm:flex-row"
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
					className="btn btn-primary shrink-0"
					disabled={isSending || !email.trim()}
				>
					{isSending ? "Inviting…" : "Invite"}
				</button>
			</form>
		</section>
	);
};

const AccountsSection = ({ setNotice }: SectionProps) => {
	const { results, status, loadMore } = usePaginatedQuery(
		api.adminPanel.listAccounts,
		{},
		{ initialNumItems: PAGE_SIZE },
	);
	const everythingLoaded = status === "Exhausted";
	const usedBytes = results.reduce((sum, a) => sum + a.usedBytes, 0);

	return (
		<section className="surface mt-4 p-5" aria-label="Accounts">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h2 className="text-lg">Accounts</h2>
				{everythingLoaded ? (
					<span className="text-sm text-[var(--muted-2)]">
						{results.length} {results.length === 1 ? "account" : "accounts"},{" "}
						{formatStorage(usedBytes)} stored
					</span>
				) : null}
			</div>
			{status === "LoadingFirstPage" ? (
				<p className="mt-4 text-sm text-[var(--muted-2)]">Loading…</p>
			) : null}
			<ul className="mt-2 divide-y divide-[var(--outline)]">
				{results.map((account) => (
					<AccountItem
						key={account.id}
						account={account}
						setNotice={setNotice}
					/>
				))}
			</ul>
			{status === "CanLoadMore" || status === "LoadingMore" ? (
				<button
					type="button"
					className="btn btn-ghost mt-3 text-xs"
					disabled={status === "LoadingMore"}
					onClick={() => loadMore(PAGE_SIZE)}
				>
					Show more
				</button>
			) : null}
		</section>
	);
};

const AccountItem = ({
	account,
	setNotice,
}: SectionProps & { account: AdminAccount }) => {
	const sendPasswordLink = useAction(api.adminPanel.sendPasswordLink);
	const deleteAccount = useAction(api.adminPanel.deleteAccount);
	const [dialog, setDialog] = useState<"link" | "delete" | null>(null);
	const [isBusy, setIsBusy] = useState(false);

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

	const facts = [
		account.plan === "supporter" ? "Supporter" : null,
		`Joined ${formatDate(account.createdAt)}`,
		!account.hasSignedIn
			? "Hasn't signed in yet"
			: account.lastReadAt
				? `Last read ${formatDate(account.lastReadAt)}`
				: "Hasn't read anything yet",
		account.emailConfirmed ? null : "Email not confirmed",
	].filter((fact) => fact !== null);

	return (
		<li className="py-4">
			<div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
				<div className="min-w-0">
					<div className="break-all font-medium">
						{account.email}
						{account.isAdmin ? (
							<span className="ml-2 whitespace-nowrap break-normal text-xs text-[var(--accent)]">
								You
							</span>
						) : null}
					</div>
					<div className="mt-1 text-xs text-[var(--muted-2)]">
						{facts.join(" · ")}
					</div>
				</div>
				<div className="text-sm sm:text-right">
					{account.bookCount} {account.bookCount === 1 ? "book" : "books"}
					<div className="mt-1 text-xs text-[var(--muted-2)]">
						{account.usedBytes === 0
							? "Nothing stored"
							: `${formatStorage(account.usedBytes)} of ${formatStorage(account.limitBytes)}`}
					</div>
				</div>
			</div>
			<div className="mt-3 flex flex-wrap gap-2">
				<button
					type="button"
					className="btn btn-ghost text-xs"
					disabled={isBusy}
					onClick={() => setDialog("link")}
				>
					Send password link
				</button>
				{account.isAdmin ? null : (
					<button
						type="button"
						className="btn btn-danger text-xs"
						disabled={isBusy}
						onClick={() => setDialog("delete")}
					>
						{isBusy ? "Working…" : "Delete account"}
					</button>
				)}
			</div>
			{dialog === "link" ? (
				<ConfirmDialog
					title="Send a password link?"
					message={`${account.email} will get an email with a link to choose a new password. Their current password keeps working until they do.`}
					confirmLabel="Send link"
					onCancel={() => setDialog(null)}
					onConfirm={() =>
						void run(async () => {
							const { emailSent } = await sendPasswordLink({
								email: account.email,
							});
							return emailSent
								? {
										kind: "ok",
										text: `Sent a password link to ${account.email}.`,
									}
								: {
										kind: "error",
										text: "Email isn't set up, so nothing was sent.",
									};
						})
					}
				/>
			) : null}
			{dialog === "delete" ? (
				<ConfirmDialog
					title="Delete this account?"
					message={`This permanently deletes ${account.email}, their ${account.bookCount} ${account.bookCount === 1 ? "book" : "books"} and all reading progress. It can't be undone.${
						account.plan === "supporter"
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
