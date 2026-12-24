import { Link } from "@tanstack/react-router";
import {
	useAction,
	useConvexAuth,
	usePaginatedQuery,
	useQuery,
} from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../../convex/_generated/api";
import { authClient } from "../../lib/auth-client";
import { Modal } from "../Modal";
import { RequireAuth } from "../RequireAuth";
import { AccountDetail } from "./AccountDetail";
import { Accounts } from "./Accounts";
import { Activity } from "./Activity";
import { Emails } from "./Emails";
import { Overview } from "./Overview";
import { Settings } from "./Settings";
import {
	ADMIN_TABS,
	type AdminSearch,
	type Notice,
	NoticeContext,
	useRun,
} from "./shared";

const PAGE_SIZE = 20;
const NOTICE_MS = 8000;

const Message = ({ children }: { children: React.ReactNode }) => (
	<div className="surface mx-auto w-full max-w-md p-8 text-sm text-[var(--muted)]">
		{children}
	</div>
);

export const AdminPage = ({ search }: { search: AdminSearch }) => (
	<RequireAuth>
		<div className="min-h-screen px-4 py-8 sm:px-6">
			<AdminGate search={search} />
		</div>
	</RequireAuth>
);

const AdminGate = ({ search }: { search: AdminSearch }) => {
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
	return <Dashboard search={search} />;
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

const Dashboard = ({ search }: { search: AdminSearch }) => {
	const [notice, setNotice] = useState<Notice | null>(null);
	const [isInviting, setIsInviting] = useState(false);
	const siteStatus = useQuery(api.adminPanel.siteStatus);
	const { results, status, loadMore } = usePaginatedQuery(
		api.adminPanel.listAccounts,
		{},
		{ initialNumItems: PAGE_SIZE },
	);
	// Totals, charts, search and sorting cover every account, so load them all.
	// Small pages keep each request far from Convex's read limits.
	useEffect(() => {
		if (status === "CanLoadMore") {
			loadMore(PAGE_SIZE);
		}
	}, [status, loadMore]);
	// Good news fades. Errors stay until the next action.
	useEffect(() => {
		if (notice?.kind !== "ok") {
			return;
		}
		const timeout = window.setTimeout(() => setNotice(null), NOTICE_MS);
		return () => window.clearTimeout(timeout);
	}, [notice]);

	const accounts = { all: results, isLoaded: status === "Exhausted" };
	const tab = search.tab ?? "overview";

	return (
		<NoticeContext.Provider value={setNotice}>
			<div className="mx-auto w-full max-w-6xl">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<h1 className="text-3xl">Admin</h1>
					<button
						type="button"
						className="btn btn-primary text-xs"
						onClick={() => setIsInviting(true)}
					>
						Invite someone
					</button>
				</div>
				<nav
					aria-label="Admin"
					className="-mx-4 mt-4 mb-5 flex overflow-x-auto sm:gap-1 border-b border-[var(--outline)] px-4 sm:mx-0 sm:px-0"
				>
					{ADMIN_TABS.map(({ key, label }) => (
						<Link
							key={key}
							to="/admin"
							search={{ tab: key === "overview" ? undefined : key }}
							aria-current={key === tab ? "page" : undefined}
							style={{
								borderBottomColor:
									key === tab ? "var(--accent)" : "transparent",
							}}
							className={`-mb-px shrink-0 border-b-2 px-2 py-2.5 sm:px-3 text-sm font-medium transition ${
								key === tab
									? "text-[var(--ink)]"
									: "text-[var(--muted-2)] hover:text-[var(--ink)]"
							}`}
						>
							{label}
						</Link>
					))}
				</nav>
				{tab === "overview" ? (
					<Overview accounts={accounts} status={siteStatus} />
				) : null}
				{tab === "accounts" ? (
					search.account ? (
						<AccountDetail
							key={search.account}
							id={search.account}
							accounts={accounts}
						/>
					) : (
						<Accounts accounts={accounts} show={search.show} />
					)
				) : null}
				{tab === "emails" ? (
					<Emails accounts={accounts} status={siteStatus} />
				) : null}
				{tab === "activity" ? <Activity accounts={accounts} /> : null}
				{tab === "settings" ? <Settings status={siteStatus} /> : null}
			</div>
			<div className="pointer-events-none fixed inset-x-4 bottom-6 z-[60] flex justify-center">
				<div
					role="status"
					className={
						notice
							? `surface pointer-events-auto max-w-lg bg-[var(--surface-2)] px-5 py-3 text-sm ${
									notice.kind === "error"
										? "text-[var(--danger)]"
										: "text-[var(--ink)]"
								}`
							: "sr-only"
					}
				>
					{notice?.text}
				</div>
			</div>
			{isInviting ? (
				<InviteDialog onClose={() => setIsInviting(false)} />
			) : null}
		</NoticeContext.Provider>
	);
};

const InviteDialog = ({ onClose }: { onClose: () => void }) => {
	const invite = useAction(api.adminPanel.inviteAccount);
	const { run, isBusy } = useRun();
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");

	const submit = async () => {
		const address = email.trim();
		const isDone = await run(async () => {
			const { emailSent } = await invite({ email, name });
			return emailSent
				? `Invited ${address}. The link in their email works for 7 days.`
				: {
						kind: "error",
						text: `Made an account for ${address}, but email isn't set up, so no link was sent.`,
					};
		});
		if (isDone) {
			onClose();
		}
	};

	return (
		<Modal
			label="Invite someone"
			onClose={onClose}
			panelClassName="surface w-full max-w-sm p-6"
		>
			<h2 className="text-xl">Invite someone</h2>
			<p className="mt-2 text-sm text-[var(--muted)]">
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
				<div className="mt-2 flex justify-end gap-2">
					<button type="button" className="btn btn-ghost" onClick={onClose}>
						Cancel
					</button>
					<button
						type="submit"
						className="btn btn-primary"
						disabled={isBusy || !email.trim()}
					>
						{isBusy ? "Inviting…" : "Invite"}
					</button>
				</div>
			</form>
		</Modal>
	);
};
