import { useState } from "react";
import { authClient } from "../lib/auth-client";
import { mustStartOver, twoStepError } from "../lib/twoStep";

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

	const submit = async () => {
		setError(null);
		setIsLoading(true);
		try {
			const result = isBackup
				? await authClient.twoFactor.verifyBackupCode({ code: code.trim() })
				: await authClient.twoFactor.verifyTotp({
						code: code.replace(/\s/g, ""),
					});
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
			<h1 className="text-2xl">One more step</h1>
			<p className="mt-1 text-sm text-[var(--muted-2)]">
				{isBackup
					? "Enter one of the backup codes you saved. Each works once."
					: "Enter the 6-digit code from your authenticator app."}
			</p>
			<form
				className="mt-6 space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<input
					key={isBackup ? "backup" : "code"}
					className="input"
					// biome-ignore lint/a11y/noAutofocus: the one field of a step the person just asked for
					autoFocus
					type="text"
					inputMode={isBackup ? "text" : "numeric"}
					autoComplete="one-time-code"
					aria-label={isBackup ? "Backup code" : "Code"}
					placeholder={isBackup ? "Backup code" : "123456"}
					required
					value={code}
					onChange={(event) => setCode(event.target.value)}
				/>
				<button
					type="submit"
					className="btn btn-primary w-full"
					disabled={isLoading || !code.trim()}
				>
					{isLoading ? "Checking…" : "Continue"}
				</button>
				{error ? (
					<p className="text-sm text-[var(--danger)]" role="alert">
						{error}
					</p>
				) : null}
				<div className="flex justify-between text-xs text-[var(--muted-2)]">
					<button
						type="button"
						className="underline"
						onClick={() => {
							setIsBackup(!isBackup);
							setCode("");
							setError(null);
						}}
					>
						{isBackup ? "Use the app instead" : "Lost your phone?"}
					</button>
					<button
						type="button"
						className="underline"
						onClick={() => onStartOver(null)}
					>
						Start again
					</button>
				</div>
				{isBackup ? (
					<p className="text-xs text-[var(--muted-2)]">
						No backup codes either? Write to{" "}
						<a className="underline" href="mailto:hello@librium.dev">
							hello@librium.dev
						</a>{" "}
						from your account's email address.
					</p>
				) : null}
			</form>
		</>
	);
};
