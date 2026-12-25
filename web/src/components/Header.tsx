import { Link } from "@tanstack/react-router";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect } from "react";
import { api } from "../../convex/_generated/api";
import { authClient } from "../lib/auth-client";
import { activeLocalUserId } from "../lib/db";
import { AccountMenu } from "./AccountMenu";
import { Icon } from "./Icon";

type HeaderProps = {
	// Lies on top of the page's picture instead of above the page.
	isOverScene?: boolean;
	// Only people who are signed in get to see this page.
	isForMembers?: boolean;
};

export default function Header({
	isOverScene = false,
	isForMembers = false,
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
	const signupEnabled = useQuery(api.config.signupEnabled);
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
			<nav className="page-width flex h-full items-center gap-7">
				<Link className="wordmark" to={isMember ? "/library" : "/"}>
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
				<div className="ml-auto flex items-center gap-2.5">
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
