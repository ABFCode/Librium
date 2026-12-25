import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { authClient } from "../lib/auth-client";
import { SendConfirmation } from "./SendConfirmation";
import { TwoStepSignIn } from "./TwoStepSignIn";

/** Signing in, both steps of it. On the front page and on its own. */
export const SignInForm = () => {
	const navigate = useNavigate();
	const signupEnabled = useQuery(api.config.signupEnabled);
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
		let isDone = false;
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
			// Still "Signing in…" until the library is there.
			isDone = true;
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
			setIsLoading(isDone);
		}
	};

	if (isSecondStep) {
		return (
			<TwoStepSignIn
				onDone={() => void navigate({ to: "/library" })}
				onStartOver={(reason) => {
					setIsSecondStep(false);
					setPassword("");
					setError(reason);
				}}
			/>
		);
	}

	return (
		<>
			<h2 className="text-2xl">Sign in</h2>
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
				<div className="flex justify-between gap-4 text-sm text-[var(--muted-2)]">
					<Link className="hover:underline" to="/forgot-password">
						Forgot password?
					</Link>
					{signupEnabled ? (
						<Link className="hover:underline" to="/sign-up">
							Create an account
						</Link>
					) : null}
				</div>
			</form>
		</>
	);
};
