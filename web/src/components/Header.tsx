import { Link } from "@tanstack/react-router";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import { authClient } from "../lib/auth-client";
import { useTrouble } from "../lib/connection";
import { activeLocalUserId } from "../lib/db";
import { AccountMenu } from "./AccountMenu";
import { ConnectionHelp } from "./ConnectionHelp";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type HeaderProps = {
	// Lies on top of the page's picture instead of above the page.
	isOverScene?: boolean;
	// Only people who are signed in get to see this page.
	isForMembers?: boolean;
	discovering?: boolean;
};

export default function Header({
	isOverScene = false,
	isForMembers = false,
	discovering = false,
}: HeaderProps) {
	const { data: session, isPending } = authClient.useSession();
	const user = session?.user;
	// Someone who was signed in here most likely still is. Saying "Sign in" until
	// the server answers would flash by on every visit.
	const isMember =
		Boolean(user) ||
		isForMembers ||
		(isPending && activeLocalUserId() !== null);
	const { isAuthenticated } = useConvexAuth();
	const ensureViewer = useMutation(api.users.ensureViewer);
	// No sign-up link unless it is known to be open.
	const signupEnabled = useQuery(
		api.config.signupEnabled,
		isMember ? "skip" : {},
	);
	const adminAccess = useQuery(
		api.adminPanel.access,
		isAuthenticated ? {} : "skip",
	);
	const showAdmin = adminAccess === "granted" || adminAccess === "unconfirmed";

	useEffect(() => {
		if (isAuthenticated) {
			void ensureViewer({});
		}
	}, [isAuthenticated, ensureViewer]);

	return (
		<header className={`app-header ${isOverScene ? "is-over-scene" : ""}`}>
			<nav className="page-width flex h-full items-center gap-2 md:gap-7">
				<Link
					className="wordmark max-[360px]:text-xl"
					to={isMember ? "/library" : "/"}
				>
					Librium
				</Link>
				{isMember ? (
					<div className="hidden items-center gap-5 md:flex">
						<Link
							className="header-link"
							to="/library"
							activeProps={{ className: "is-active" }}
						>
							Library
						</Link>
						<Link
							className="header-link"
							to="/discover"
							activeProps={{ className: "is-active" }}
						>
							Discover
						</Link>
						{showAdmin ? (
							<Link
								className="header-link"
								to="/admin"
								activeProps={{ className: "is-active" }}
							>
								Admin
							</Link>
						) : null}
					</div>
				) : null}
				<div className="ml-auto flex items-center gap-2.5 max-[360px]:gap-1.5">
					<ConnectionNote />
					{isMember && (
						<Link
							className="header-link md:hidden text-sm"
							to={discovering ? "/library" : "/discover"}
						>
							{discovering ? "Library" : "Discover"}
						</Link>
					)}
					{isMember ? (
						<>
							<Link
								className="pill is-small"
								to="/import"
								activeProps={{ className: "hidden" }}
							>
								<Icon name="plus" size={16} />
								<span className="max-sm:sr-only">Add books</span>
							</Link>
							{user ? (
								<AccountMenu user={user} showAdmin={showAdmin} />
							) : (
								<span className="account-initial" />
							)}
						</>
					) : (
						<>
							<Link
								className="header-link"
								to="/sign-in"
								activeProps={{ className: "hidden" }}
							>
								Sign in
							</Link>
							{signupEnabled ? (
								<Link
									className="pill is-small ml-2"
									to="/sign-up"
									activeProps={{ className: "hidden" }}
								>
									Sign up
								</Link>
							) : null}
						</>
					)}
				</div>
			</nav>
		</header>
	);
}

/** Says that nothing is synced for now, and on a tap why. */
const ConnectionNote = () => {
	const trouble = useTrouble();
	const [isOpen, setIsOpen] = useState(false);
	return (
		<>
			<span aria-live="polite">
				{trouble ? (
					<button
						type="button"
						className="header-link px-1.5 text-sm"
						onClick={() => setIsOpen(true)}
					>
						{trouble === "offline" ? "Offline" : "Not connected"}
					</button>
				) : null}
			</span>
			{trouble && isOpen ? (
				<Modal
					label="Connection"
					onClose={() => setIsOpen(false)}
					panelClassName="surface w-full max-w-sm p-6 text-sm text-[var(--muted)]"
				>
					<h2 className="mb-2 text-lg text-[var(--ink)]">
						{trouble === "offline" ? "Offline" : "Not connected"}
					</h2>
					<p className="mb-3">
						You can read the books on this device. Your place is kept here and
						synced once the connection is back.
					</p>
					<ConnectionHelp trouble={trouble} />
				</Modal>
			) : null}
		</>
	);
};
