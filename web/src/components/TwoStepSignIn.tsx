import { useState } from "react";
import { authClient } from "../lib/auth-client";
import { mustStartOver, twoStepError } from "../lib/twoStep";
import { CodeInput } from "./CodeInput";

/** The second step of signing in, once the password was right. */
export const TwoStepSignIn = ({
	onDone,
	onStartOver,
}: {
	onDone: () => void;
	onStartOver: (reason: string | null) => void;
}) => {
	const [isBackup, setIsBackup] = useState(false);
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(false);

	const submit = async (entered: string) => {
		setError(null);
		setIsLoading(true);
		try {
			const result = isBackup
				? await authClient.twoFactor.verifyBackupCode({ code: entered })
				: await authClient.twoFactor.verifyTotp({ code: entered });
			if (!result.error) {
				onDone();
				return;
			}
			if (mustStartOver(result.error)) {
				onStartOver(twoStepError(result.error));
				return;
			}
			setError(twoStepError(result.error));
			setCode("");
		} catch {
			setError("Couldn't reach Librium. Check your connection and try again.");
		} finally {
			setIsLoading(false);
		}
	};

	return (
		<>
			<h2 className="text-2xl">
				{isBackup ? "Use a backup code" : "Enter your code"}
			</h2>
			<p className="mt-1 text-sm text-[var(--muted-2)]">
				{isBackup
					? "One of the ten you saved when you set this up. Each works once."
					: "Open your authenticator app for the 6 digits."}
			</p>
			<form
				className="mt-6 space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					void submit(code.trim());
				}}
			>
				{isBackup ? (
					<input
						className="input py-3 text-center text-lg"
						// biome-ignore lint/a11y/noAutofocus: the one field of a step the person just asked for
						autoFocus
						type="text"
						autoComplete="off"
						autoCapitalize="none"
						spellCheck={false}
						aria-label="Backup code"
						placeholder="xxxxx-xxxxx"
						value={code}
						onChange={(event) => setCode(event.target.value)}
					/>
				) : (
					<CodeInput
						value={code}
						onChange={setCode}
						onComplete={(digits) => void submit(digits)}
						isDisabled={isLoading}
					/>
				)}
				{error ? (
					<p className="text-sm text-[var(--danger)]" role="alert">
						{error}
					</p>
				) : null}
				<button
					type="submit"
					className="btn btn-primary w-full"
					disabled={isLoading || (isBackup ? !code.trim() : code.length < 6)}
				>
					{isLoading ? "Checking…" : "Sign in"}
				</button>
			</form>
			<div className="mt-6 space-y-2 border-t border-[var(--outline)] pt-4 text-sm text-[var(--muted-2)]">
				<button
					type="button"
					className="block hover:text-[var(--ink)] hover:underline"
					onClick={() => {
						setIsBackup(!isBackup);
						setCode("");
						setError(null);
					}}
				>
					{isBackup
						? "Use my authenticator app instead"
						: "Use a backup code instead"}
				</button>
				<button
					type="button"
					className="block hover:text-[var(--ink)] hover:underline"
					onClick={() => onStartOver(null)}
				>
					Sign in as someone else
				</button>
				{isBackup ? (
					<p className="pt-1 text-xs">
						No codes left? Write to{" "}
						<a className="underline" href="mailto:hello@librium.dev">
							hello@librium.dev
						</a>{" "}
						from your account's email address.
					</p>
				) : null}
			</div>
		</>
	);
};
