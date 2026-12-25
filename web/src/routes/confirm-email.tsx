import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { GateScene } from "../components/GateScene";
import { SendConfirmation } from "../components/SendConfirmation";
import { Waiting } from "../components/Waiting";
import { authClient } from "../lib/auth-client";

// Landing page for the emailed confirmation link, which carries ?token=….
export const Route = createFileRoute("/confirm-email")({
	validateSearch: (search: Record<string, unknown>) => ({
		token: typeof search.token === "string" ? search.token : undefined,
	}),
	component: ConfirmEmail,
	staticData: { scene: true, gate: true },
});

function ConfirmEmail() {
	const { token } = Route.useSearch();
	const { data: session } = authClient.useSession();
	const [state, setState] = useState<"checking" | "done" | "dead" | "offline">(
		token ? "checking" : "dead",
	);
	const [email, setEmail] = useState("");

	useEffect(() => {
		if (!token) {
			return;
		}
		// Opening the link twice is fine: a confirmed address stays confirmed.
		authClient
			.verifyEmail({ query: { token } })
			.then(({ error }) => {
				// No status means no answer from the server.
				setState(!error ? "done" : error.status ? "dead" : "offline");
			})
			.catch(() => setState("offline"));
	}, [token]);

	return (
		<GateScene>
			{state === "checking" ? <Waiting label="Confirming your email" /> : null}
			{state === "done" ? (
				<>
					<h2 className="text-2xl">Email confirmed</h2>
					<p className="mt-2 text-sm text-[var(--muted)]">
						{session
							? "Thanks. Everything is ready."
							: "Thanks. Now sign in with the password you chose."}
					</p>
					{session ? (
						// A full load, because the open page still thinks the address
						// is unconfirmed.
						<a className="btn btn-primary mt-6 w-full" href="/library">
							Open your library
						</a>
					) : (
						<Link className="btn btn-primary mt-6 w-full" to="/sign-in">
							Sign in
						</Link>
					)}
				</>
			) : null}
			{state === "offline" ? (
				<>
					<h2 className="text-2xl">Couldn't reach Librium</h2>
					<p className="mt-2 text-sm text-[var(--muted)]">
						Check your connection, then open the link again.
					</p>
				</>
			) : null}
			{state === "dead" ? (
				<>
					<h2 className="text-2xl">This link no longer works</h2>
					<p className="mt-2 text-sm text-[var(--muted)]">
						Links last a day. If you already confirmed your email, just sign in.
						Otherwise get a new link.
					</p>
					<div className="mt-5 space-y-3">
						{session ? null : (
							<input
								className="input"
								type="email"
								autoComplete="email"
								aria-label="Email"
								placeholder="Email"
								value={email}
								onChange={(event) => setEmail(event.target.value)}
							/>
						)}
						<SendConfirmation
							email={session?.user.email ?? email.trim()}
							label="Send a new link"
						/>
						<Link
							className="text-xs text-[var(--muted-2)] underline"
							to="/sign-in"
						>
							Go to sign in
						</Link>
					</div>
				</>
			) : null}
		</GateScene>
	);
}
