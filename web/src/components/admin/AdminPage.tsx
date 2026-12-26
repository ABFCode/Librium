import { Link } from "@tanstack/react-router";
import { useAction, useConvexAuth, useQuery } from "convex/react";
// Not the hook from convex/react: that one leaves a page's end open, so an
// account added or deleted meanwhile would show twice or not at all.
import { usePaginatedQuery } from "convex-helpers/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import { authClient } from "../../lib/auth-client";
import { useTrouble } from "../../lib/connection";
import { ConnectionHelp } from "../ConnectionHelp";
import { Icon } from "../Icon";
import { Modal } from "../Modal";
import { RequireAuth } from "../RequireAuth";
import { SendConfirmation } from "../SendConfirmation";
import { Waiting } from "../Waiting";
import { AccountDetail } from "./AccountDetail";
import { Accounts } from "./Accounts";
import { Activity } from "./Activity";
import { Emails } from "./Emails";
import { Errors } from "./Errors";
import { Overview } from "./Overview";
import { Settings } from "./Settings";
import { Storage } from "./Storage";
import {
	ADMIN_TABS,
	type AdminSearch,
	type Notice,
	NoticeContext,
	useRun,
} from "./shared";

const PAGE_SIZE = 100;
const NOTICE_MS = 8000;

const Message = ({ children }: { children: React.ReactNode }) => (
	<div className="surface mx-auto w-full max-w-md p-8 text-sm text-[var(--muted)]">
		{children}
	</div>
);

export const AdminPage = ({ search }: { search: AdminSearch }) => (
	<RequireAuth>
		<div className="page-width min-h-screen py-8">
			<AdminGate search={search} />
		</div>
	</RequireAuth>
);

const AdminGate = ({ search }: { search: AdminSearch }) => {
	const { isAuthenticated } = useConvexAuth();
	const access = useQuery(api.adminPanel.access);
	const trouble = useTrouble();

	// RequireAuth also lets a known device in while the server is unreachable.
	if (!isAuthenticated || access === undefined) {
		return (
			<Message>
				{trouble ? (
					<ConnectionHelp trouble={trouble} />
				) : (
					<Waiting label="Connecting" />
				)}
			</Message>
		);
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
	return (
		<Message>
			<h1 className="text-xl text-[var(--ink)]">Confirm your email first</h1>
			<p className="mt-2 mb-5">
				The admin page only opens for a confirmed address. Open the link we send
				you, then come back here.
			</p>
			<SendConfirmation
				email={session?.user.email ?? ""}
				label="Send the link"
			/>
		</Message>
	);
};

const Dashboard = ({ search }: { search: AdminSearch }) => {
	const [notice, setNotice] = useState<Notice | null>(null);
	const [isInviting, setIsInviting] = useState(false);
	const siteStatus = useQuery(api.adminPanel.siteStatus);
	const tab = search.tab ?? "overview";
	// Totals, charts, search and sorting cover every account, so these tabs
	// load them all. Once loaded they stay, so that going back is instant.
	const wantsAll = useRef(false);
	wantsAll.current ||=
		tab === "overview" ||
		tab === "storage" ||
		(tab === "accounts" && !search.account);
	const { results, status, loadMore } = usePaginatedQuery(
		api.adminPanel.listAccounts,
		wantsAll.current ? {} : "skip",
		{ initialNumItems: PAGE_SIZE },
	);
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
	const limitsOn = siteStatus?.storageLimitsOn ?? true;

	return (
		<NoticeContext.Provider value={setNotice}>
			<div>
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
					className="-mx-5 mt-4 mb-5 flex overflow-x-auto px-5 shadow-[inset_0_-1px_0_var(--outline)] sm:mx-0 sm:gap-1 sm:px-0"
				>
					{ADMIN_TABS.map(({ key, label }) => (
						<Link
							key={key}
							to="/admin"
							search={{ tab: key === "overview" ? undefined : key }}
							// Exactly one tab is the current page.
							activeOptions={{ exact: true, explicitUndefined: true }}
							aria-current={key === tab ? "page" : undefined}
							style={{
								borderBottomColor:
									key === tab ? "var(--accent)" : "transparent",
							}}
							className={`shrink-0 border-b-2 px-1 py-2.5 text-[13px] sm:px-3 sm:text-sm font-medium transition ${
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
							limitsOn={limitsOn}
							search={search}
						/>
					) : (
						<Accounts accounts={accounts} limitsOn={limitsOn} search={search} />
					)
				) : null}
				{tab === "storage" ? (
					<Storage accounts={accounts} status={siteStatus} />
				) : null}
				{tab === "emails" ? <Emails status={siteStatus} /> : null}
				{tab === "errors" ? <Errors /> : null}
				{tab === "activity" ? <Activity /> : null}
				{tab === "settings" ? <Settings status={siteStatus} /> : null}
			</div>
			<div className="pointer-events-none fixed inset-x-4 bottom-6 z-[60] flex justify-center">
				<div
					className={
						notice
							? "surface pointer-events-auto flex max-w-lg items-start gap-3 bg-[var(--surface-2)] py-3 pr-3 pl-5 text-sm"
							: "sr-only"
					}
				>
					<span
						role="status"
						className={notice?.kind === "error" ? "text-[var(--danger)]" : ""}
					>
						{notice?.text}
					</span>
					{notice ? (
						<button
							type="button"
							className="shrink-0 text-[var(--muted-2)] hover:text-[var(--ink)]"
							onClick={() => setNotice(null)}
						>
							<span className="sr-only">Dismiss</span>
							<Icon name="close" />
						</button>
					) : null}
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
			const result = await invite({ email, name });
			if (result === "sent") {
				return `Invited ${address}. The link in their email works for 7 days.`;
			}
			return {
				kind: "error",
				text:
					result === "failed"
						? `Made an account for ${address}, but the email couldn't be sent. Find them under Accounts and choose "Send invite again".`
						: `Made an account for ${address}, but email isn't set up, so no link was sent.`,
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
