import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { LegalLinks } from "../components/LegalLinks";
import { SendConfirmation } from "../components/SendConfirmation";
import { TwoStepSignIn } from "../components/TwoStepSignIn";
import { authClient } from "../lib/auth-client";

export const Route = createFileRoute("/sign-in")({
	component: SignIn,
});

function SignIn() {
	const navigate = useNavigate();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [isUnconfirmed, setIsUnconfirmed] = useState(false);
	const [isSecondStep, setIsSecondStep] = useState(false);

	const submit = async () => {
		setError(null);
		setIsUnconfirmed(false);
		setIsLoading(true);
		try {
			const result = await authClient.signIn.email({
				email,
				password,
				fetchOptions: { throw: false },
			});
			if (result.data && "twoFactorRedirect" in result.data) {
				setIsSecondStep(true);
				return;
			}
			if (result?.error) {
				setIsUnconfirmed(result.error.code === "EMAIL_NOT_VERIFIED");
				setError(
					result.error.code === "EMAIL_NOT_VERIFIED"
						? "Confirm your email first. We sent you a link when you signed up."
						: result.error.message || "Unable to sign in",
				);
				return;
			}
			navigate({ to: "/library" });
		} catch (err) {
			const message =
				err && typeof err === "object" && "data" in err
					? JSON.stringify(err.data)
					: err instanceof Error
						? err.message
						: "Unable to sign in";
			setError(message);
		} finally {
			setIsLoading(false);
		}
	};

	if (isSecondStep) {
		return (
			<div className="flex min-h-[calc(100vh-120px)] items-center justify-center px-6 py-12">
				<div className="surface w-full max-w-sm p-8">
					<TwoStepSignIn
						onDone={() => void navigate({ to: "/library" })}
						onStartOver={(reason) => {
							setIsSecondStep(false);
							setPassword("");
							setError(reason);
						}}
					/>
				</div>
			</div>
		);
	}

	return (
		<div className="flex min-h-[calc(100vh-120px)] items-center justify-center px-6 py-12">
			<div className="surface w-full max-w-sm p-8">
				<h1 className="text-2xl">Sign in</h1>
				<p className="mt-1 text-sm text-[var(--muted-2)]">
					Pick up where you left off.
				</p>
				<form
					className="mt-6 space-y-3"
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
					}}
				>
					<input
						className="input"
						type="email"
						name="email"
						autoComplete="email"
						aria-label="Email"
						placeholder="Email"
						required
						value={email}
						onChange={(event) => setEmail(event.target.value)}
					/>
					<input
						className="input"
						type="password"
						name="password"
						autoComplete="current-password"
						aria-label="Password"
						placeholder="Password"
						required
						value={password}
						onChange={(event) => setPassword(event.target.value)}
					/>
					<button
						type="submit"
						className="btn btn-primary w-full"
						disabled={isLoading || !email || !password}
					>
						{isLoading ? "Signing in…" : "Sign in"}
					</button>
					{error ? (
						<p className="text-sm text-[var(--danger)]" role="alert">
							{error}
						</p>
					) : null}
					{isUnconfirmed ? <SendConfirmation email={email} /> : null}
					<p className="text-xs text-[var(--muted-2)]">
						<Link className="underline" to="/forgot-password">
							Forgot password?
						</Link>
					</p>
				</form>
				<LegalLinks className="mt-6" />
			</div>
		</div>
	);
}
