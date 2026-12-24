import { useState } from "react";
import { authClient } from "../lib/auth-client";
import { keyFromUri, twoStepError } from "../lib/twoStep";
import { Modal } from "./Modal";
import { QrCode } from "./QrCode";

type Step =
	| { name: "password" }
	| { name: "scan"; uri: string; backupCodes: string[] }
	| { name: "codes"; backupCodes: string[]; isNew: boolean }
	| { name: "off" };

/** Turn two-step sign-in on, or get new backup codes and turn it off. */
export const TwoStepDialog = ({
	isOn,
	onClose,
}: {
	isOn: boolean;
	onClose: () => void;
}) => {
	// Fixed at opening: turning it on halfway must not switch the dialog over.
	const [wasOn] = useState(isOn);
	const [step, setStep] = useState<Step>({ name: "password" });
	const [password, setPassword] = useState("");
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isBusy, setIsBusy] = useState(false);

	const attempt = async <Data,>(
		work: () => Promise<{
			data: Data | null;
			error: { code?: string; status?: number } | null;
		}>,
		onSuccess: (data: Data) => void,
	) => {
		setError(null);
		setIsBusy(true);
		try {
			const result = await work();
			if (result.error || !result.data) {
				setError(twoStepError(result.error ?? {}));
			} else {
				onSuccess(result.data);
			}
		} catch {
			setError("Couldn't reach Librium. Check your connection and try again.");
		} finally {
			setIsBusy(false);
		}
	};

	const start = () =>
		attempt(
			() => authClient.twoFactor.enable({ password }),
			(data) => {
				if (data.method === "totp") {
					setStep({
						name: "scan",
						uri: data.totpURI,
						backupCodes: data.backupCodes,
					});
				}
			},
		);
	const confirmCode = (backupCodes: string[]) =>
		attempt(
			() => authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") }),
			() => setStep({ name: "codes", backupCodes, isNew: false }),
		);
	const renewCodes = () =>
		attempt(
			() => authClient.twoFactor.generateBackupCodes({ password }),
			(data) =>
				setStep({ name: "codes", backupCodes: data.backupCodes, isNew: true }),
		);
	const turnOff = () =>
		attempt(
			() => authClient.twoFactor.disable({ password }),
			() => setStep({ name: "off" }),
		);

	const errorLine = error ? (
		<p className="text-sm text-[var(--danger)]" role="alert">
			{error}
		</p>
	) : null;

	return (
		<Modal
			label="Two-step sign-in"
			onClose={onClose}
			panelClassName="surface max-h-[90vh] w-full max-w-sm overflow-y-auto p-6"
		>
			<h2 className="text-xl">Two-step sign-in</h2>
			{step.name === "password" ? (
				<form
					className="mt-3 space-y-3"
					onSubmit={(event) => {
						event.preventDefault();
						if (!wasOn) {
							void start();
						}
					}}
				>
					<p className="text-sm text-[var(--muted)]">
						{wasOn
							? "It's on. Enter your password to get new backup codes or to turn it off."
							: "Signing in will take your password and a code from an app on your phone, such as Google Authenticator, 1Password, or Authy. Enter your password to start."}
					</p>
					<input
						className="input"
						type="password"
						autoComplete="current-password"
						aria-label="Password"
						placeholder="Password"
						value={password}
						onChange={(event) => setPassword(event.target.value)}
					/>
					{errorLine}
					<div className="flex flex-wrap justify-end gap-2">
						<button type="button" className="btn btn-ghost" onClick={onClose}>
							Cancel
						</button>
						{wasOn ? (
							<>
								<button
									type="button"
									className="btn btn-danger"
									disabled={isBusy || !password}
									onClick={() => void turnOff()}
								>
									Turn off
								</button>
								<button
									type="button"
									className="btn btn-primary"
									disabled={isBusy || !password}
									onClick={() => void renewCodes()}
								>
									New backup codes
								</button>
							</>
						) : (
							<button
								type="submit"
								className="btn btn-primary"
								disabled={isBusy || !password}
							>
								{isBusy ? "Checking…" : "Continue"}
							</button>
						)}
					</div>
				</form>
			) : null}
			{step.name === "scan" ? (
				<form
					className="mt-3 space-y-3"
					onSubmit={(event) => {
						event.preventDefault();
						void confirmCode(step.backupCodes);
					}}
				>
					<p className="text-sm text-[var(--muted)]">
						Scan this with your authenticator app, then enter the 6-digit code
						it shows.
					</p>
					<div className="flex justify-center">
						<QrCode text={step.uri} label="Code to scan" />
					</div>
					<details className="text-xs text-[var(--muted-2)]">
						<summary className="cursor-pointer">Can't scan it?</summary>
						<p className="mt-2">Type this key into the app:</p>
						<p className="mt-1 select-all break-words font-mono text-sm text-[var(--ink)]">
							{keyFromUri(step.uri)}
						</p>
					</details>
					<input
						className="input"
						type="text"
						inputMode="numeric"
						autoComplete="one-time-code"
						aria-label="Code"
						placeholder="123456"
						value={code}
						onChange={(event) => setCode(event.target.value)}
					/>
					{errorLine}
					<div className="flex justify-end gap-2">
						<button type="button" className="btn btn-ghost" onClick={onClose}>
							Cancel
						</button>
						<button
							type="submit"
							className="btn btn-primary"
							disabled={isBusy || !code.trim()}
						>
							{isBusy ? "Checking…" : "Turn on"}
						</button>
					</div>
				</form>
			) : null}
			{step.name === "codes" ? (
				<BackupCodes
					codes={step.backupCodes}
					isNew={step.isNew}
					onClose={onClose}
				/>
			) : null}
			{step.name === "off" ? (
				<>
					<p className="mt-3 text-sm text-[var(--muted)]" role="status">
						It's off. Signing in takes only your password now. You can delete
						Librium from your authenticator app.
					</p>
					<div className="mt-4 flex justify-end">
						<button type="button" className="btn btn-primary" onClick={onClose}>
							Done
						</button>
					</div>
				</>
			) : null}
		</Modal>
	);
};

const BackupCodes = ({
	codes,
	isNew,
	onClose,
}: {
	codes: string[];
	isNew: boolean;
	onClose: () => void;
}) => {
	const [isCopied, setIsCopied] = useState(false);
	const text = codes.join("\n");
	const download = () => {
		const url = URL.createObjectURL(
			new Blob([`Librium backup codes. Each works once.\n\n${text}\n`], {
				type: "text/plain",
			}),
		);
		const link = document.createElement("a");
		link.href = url;
		link.download = "librium-backup-codes.txt";
		link.click();
		URL.revokeObjectURL(url);
	};
	return (
		<div className="mt-3 space-y-3">
			<p className="text-sm text-[var(--muted)]" role="status">
				{isNew
					? "These replace your old backup codes, which no longer work."
					: "It's on. Save these backup codes too."}{" "}
				If you lose your phone, each one gets you in once. They won't be shown
				again.
			</p>
			<ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-[var(--radius-md)] bg-[var(--surface-2)] p-4 font-mono text-sm">
				{codes.map((backupCode) => (
					<li key={backupCode}>{backupCode}</li>
				))}
			</ul>
			<div className="flex flex-wrap justify-end gap-2">
				<button
					type="button"
					className="btn btn-ghost"
					onClick={() => {
						void navigator.clipboard
							.writeText(text)
							.then(() => setIsCopied(true));
					}}
				>
					{isCopied ? "Copied" : "Copy"}
				</button>
				<button type="button" className="btn btn-ghost" onClick={download}>
					Download
				</button>
				<button type="button" className="btn btn-primary" onClick={onClose}>
					I saved them
				</button>
			</div>
		</div>
	);
};
