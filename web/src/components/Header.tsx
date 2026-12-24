import { Link } from "@tanstack/react-router";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect } from "react";
import { api } from "../../convex/_generated/api";
import { authClient } from "../lib/auth-client";
import { AccountMenu } from "./AccountMenu";
import { Icon } from "./Icon";

type HeaderProps = {
	// Lies on top of the page's landscape instead of above the page.
	isOverScene?: boolean;
};

export default function Header({ isOverScene = false }: HeaderProps) {
	const { data: session } = authClient.useSession();
	const user = session?.user;
	const { isAuthenticated } = useConvexAuth();
	const ensureViewer = useMutation(api.users.ensureViewer);
	// Hide the sign-up link when registration is closed on this instance.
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
				<Link className="wordmark" to="/">
					Librium
				</Link>
				{user ? (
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
					{user ? (
						<>
							<Link
								className="seal is-small"
								to="/import"
								activeProps={{ className: "hidden" }}
							>
								<Icon name="plus" size={16} />
								<span className="max-sm:sr-only">Add books</span>
							</Link>
							<AccountMenu user={user} showAdmin={showAdmin} />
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
							{signupEnabled === false ? null : (
								<Link
									className="seal is-small ml-2"
									to="/sign-up"
									activeProps={{ className: "hidden" }}
								>
									Sign up
								</Link>
							)}
						</>
					)}
				</div>
			</nav>
		</header>
	);
}
