import { useState } from "react";
import { authClient } from "../lib/auth-client";
import { keyFromUri, shortUri, twoStepError } from "../lib/twoStep";
import { CodeInput } from "./CodeInput";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { QrCode } from "./QrCode";

type Step =
	| { name: "password" }
	| { name: "scan"; uri: string; backupCodes: string[] }
	| { name: "codes"; backupCodes: string[]; isNew: boolean }
	| { name: "manage" }
	| { name: "confirm"; action: "renew" | "turnOff" }
	| { name: "off" };

const SETUP: Partial<Record<Step["name"], number>> = {
	password: 1,
	scan: 2,
	codes: 3,
};

/** Set two-step sign-in up, or get new backup codes and turn it off. */
export const TwoStepDialog = ({
	isOn,
	onClose,
}: {
	isOn: boolean;
	onClose: () => void;
}) => {
	// Fixed at opening: turning it on halfway must not switch the dialog over.
	const [step, setStep] = useState<Step>(
		isOn ? { name: "manage" } : { name: "password" },
	);
	const [password, setPassword] = useState("");
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isBusy, setIsBusy] = useState(false);

	const goTo = (next: Step) => {
		setError(null);
		setPassword("");
		setCode("");
		setStep(next);
	};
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
				setCode("");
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
					goTo({
						name: "scan",
						uri: data.totpURI,
						backupCodes: data.backupCodes,
					});
				}
			},
		);
	const confirmCode = (backupCodes: string[], entered: string) =>
		attempt(
			() => authClient.twoFactor.verifyTotp({ code: entered }),
			() => goTo({ name: "codes", backupCodes, isNew: false }),
		);
	const renewCodes = () =>
		attempt(
			() => authClient.twoFactor.generateBackupCodes({ password }),
			(data) =>
				goTo({ name: "codes", backupCodes: data.backupCodes, isNew: true }),
		);
	const turnOff = () =>
		attempt(
			() => authClient.twoFactor.disable({ password }),
			() => goTo({ name: "off" }),
		);

	const errorLine = error ? (
		<p className="text-sm text-[var(--danger)]" role="alert">
			{error}
		</p>
	) : null;
	const isSetup = !(step.name === "codes" && step.isNew);
	const setupStep = isSetup ? SETUP[step.name] : undefined;

	return (
		<Modal
			label="Two-step sign-in"
			onClose={onClose}
			panelClassName="surface max-h-[92vh] w-full max-w-md overflow-y-auto p-6 sm:p-7"
		>
			<div className="flex items-start justify-between gap-4">
				<div>
					{setupStep ? (
						<p className="mb-1 text-xs text-[var(--muted-2)]">
							Two-step sign-in · Step {setupStep} of 3
						</p>
					) : null}
					<h2 className="text-2xl">{titleOf(step)}</h2>
				</div>
				{/* The codes can't be shown again, so there is no quick way out. */}
				{step.name === "codes" ? null : (
					<button type="button" className="icon-btn" onClick={onClose}>
						<span className="sr-only">Close</span>
						<Icon name="close" />
					</button>
				)}
			</div>

			{step.name === "password" ? (
				<PasswordStep
					intro="Signing in will take your password and a code from an app on your phone. If someone learns your password, they still can't get in."
					button="Continue"
					password={password}
					onPasswordChange={setPassword}
					isBusy={isBusy}
					errorLine={errorLine}
					onSubmit={() => void start()}
				/>
			) : null}

			{step.name === "scan" ? (
				<form
					className="mt-3"
					onSubmit={(event) => {
						event.preventDefault();
						void confirmCode(step.backupCodes, code);
					}}
				>
					<p className="text-sm text-[var(--muted)]">
						Scan this with an authenticator app on your phone, such as Google
						Authenticator, 1Password, or Authy.
					</p>
					{/* On a phone there is no second screen to scan from. */}
					<a className="btn btn-ghost mt-5 w-full sm:hidden" href={step.uri}>
						Open my authenticator app
					</a>
					<div className="my-5 flex justify-center">
						<QrCode text={shortUri(step.uri)} label="Code to scan" />
					</div>
					<KeyByHand secret={keyFromUri(step.uri)} />
					<div className="mt-5 space-y-3 border-t border-[var(--outline)] pt-5">
						<p className="text-sm text-[var(--muted)]">
							Then enter the 6 digits it shows.
						</p>
						<CodeInput
							value={code}
							onChange={setCode}
							onComplete={(digits) =>
								void confirmCode(step.backupCodes, digits)
							}
							isDisabled={isBusy}
						/>
						{errorLine}
						<button
							type="submit"
							className="btn btn-primary w-full"
							disabled={isBusy || code.length < 6}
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
					onDone={onClose}
				/>
			) : null}

			{step.name === "manage" ? (
				<>
					<p className="mt-2 flex items-center gap-2 text-sm text-[var(--ok)]">
						<Icon name="check" />
						On. Signing in takes your password and a code.
					</p>
					<ul className="mt-5 divide-y divide-[var(--outline)] border-t border-[var(--outline)] text-sm">
						<ManageRow
							title="Backup codes"
							text="Get ten new ones if you lost or used yours."
							button="Get new codes"
							onClick={() => goTo({ name: "confirm", action: "renew" })}
						/>
						<ManageRow
							title="Turn it off"
							text="Your password alone will be enough again."
							button="Turn off"
							isDanger
							onClick={() => goTo({ name: "confirm", action: "turnOff" })}
						/>
					</ul>
				</>
			) : null}

			{step.name === "confirm" ? (
				<PasswordStep
					intro={
						step.action === "renew"
							? "Your old backup codes stop working once you get new ones."
							: "Anyone who learns your password could then get into your account."
					}
					button={step.action === "renew" ? "Get new codes" : "Turn off"}
					isDanger={step.action === "turnOff"}
					password={password}
					onPasswordChange={setPassword}
					isBusy={isBusy}
					errorLine={errorLine}
					onBack={() => goTo({ name: "manage" })}
					onSubmit={() =>
						void (step.action === "renew" ? renewCodes() : turnOff())
					}
				/>
			) : null}

			{step.name === "off" ? (
				<>
					<p className="mt-2 text-sm text-[var(--muted)]" role="status">
						Signing in takes only your password now. You can delete Librium from
						your authenticator app.
					</p>
					<button
						type="button"
						className="btn btn-primary mt-6 w-full"
						onClick={onClose}
					>
						Done
					</button>
				</>
			) : null}
		</Modal>
	);
};

const titleOf = (step: Step): string => {
	switch (step.name) {
		case "password":
			return "Add a second step";
		case "scan":
			return "Connect your app";
		case "codes":
			return step.isNew ? "Your new backup codes" : "Save your backup codes";
		case "manage":
			return "Two-step sign-in";
		case "confirm":
			return step.action === "renew" ? "Get new backup codes" : "Turn it off?";
		case "off":
			return "It's off";
	}
};

const PasswordStep = ({
	intro,
	button,
	isDanger = false,
	password,
	onPasswordChange,
	isBusy,
	errorLine,
	onBack,
	onSubmit,
}: {
	intro: string;
	button: string;
	isDanger?: boolean;
	password: string;
	onPasswordChange: (password: string) => void;
	isBusy: boolean;
	errorLine: React.ReactNode;
	onBack?: () => void;
	onSubmit: () => void;
}) => (
	<form
		className="mt-2"
		onSubmit={(event) => {
			event.preventDefault();
			onSubmit();
		}}
	>
		<p className="text-sm text-[var(--muted)]">{intro}</p>
		<label className="mt-5 block text-sm">
			Your password
			<input
				className="input mt-1.5"
				// biome-ignore lint/a11y/noAutofocus: the one field of a step the person just asked for
				autoFocus
				data-autofocus=""
				type="password"
				autoComplete="current-password"
				value={password}
				onChange={(event) => onPasswordChange(event.target.value)}
			/>
		</label>
		<div className="mt-3">{errorLine}</div>
		<div className="mt-5 flex gap-2">
			{onBack ? (
				<button type="button" className="btn btn-ghost" onClick={onBack}>
					Back
				</button>
			) : null}
			<button
				type="submit"
				className={`btn flex-1 ${isDanger ? "btn-danger" : "btn-primary"}`}
				disabled={isBusy || !password}
			>
				{isBusy ? "Checking…" : button}
			</button>
		</div>
	</form>
);

const ManageRow = ({
	title,
	text,
	button,
	isDanger = false,
	onClick,
}: {
	title: string;
	text: string;
	button: string;
	isDanger?: boolean;
	onClick: () => void;
}) => (
	<li className="flex items-center justify-between gap-4 py-4">
		<div>
			<div>{title}</div>
			<p className="mt-0.5 text-xs text-[var(--muted-2)]">{text}</p>
		</div>
		<button
			type="button"
			className={`btn shrink-0 text-xs ${isDanger ? "btn-danger" : "btn-ghost"}`}
			onClick={onClick}
		>
			{button}
		</button>
	</li>
);

const useCopy = () => {
	const [isCopied, setIsCopied] = useState(false);
	const copy = (text: string) =>
		void navigator.clipboard.writeText(text).then(() => setIsCopied(true));
	return { isCopied, copy };
};

/** For a phone that can't scan, or setting up on the phone itself. */
const KeyByHand = ({ secret }: { secret: string }) => {
	const [isShown, setIsShown] = useState(false);
	const { isCopied, copy } = useCopy();
	if (!isShown) {
		return (
			<button
				type="button"
				className="mx-auto block text-sm text-[var(--muted-2)] hover:text-[var(--ink)] hover:underline"
				onClick={() => setIsShown(true)}
			>
				Can't scan it? Show the key
			</button>
		);
	}
	return (
		<div className="flex items-start justify-between gap-4 rounded-[var(--radius-md)] bg-[var(--surface-2)] px-4 py-3">
			<p
				className="select-all break-words font-mono text-sm leading-relaxed"
				data-testid="two-step-key"
			>
				{secret}
			</p>
			<button
				type="button"
				className="shrink-0 text-sm text-[var(--accent)] hover:underline"
				onClick={() => copy(secret.replaceAll(" ", ""))}
			>
				{isCopied ? "Copied" : "Copy"}
			</button>
		</div>
	);
};

const BackupCodes = ({
	codes,
	isNew,
	onDone,
}: {
	codes: string[];
	isNew: boolean;
	onDone: () => void;
}) => {
	const { isCopied, copy } = useCopy();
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
		<div className="mt-2">
			<p className="text-sm text-[var(--muted)]" role="status">
				{isNew ? "The old ones no longer work. " : "Two-step sign-in is on. "}
				If you lose your phone, each of these gets you in once. Keep them
				somewhere other than your phone. You won't see them again.
			</p>
			<ul className="mt-5 grid grid-cols-2 gap-y-2.5 rounded-[var(--radius-md)] bg-[var(--surface-2)] px-5 py-4 text-center font-mono text-[15px]">
				{codes.map((backupCode) => (
					<li key={backupCode}>{backupCode}</li>
				))}
			</ul>
			<div className="mt-3 grid grid-cols-2 gap-2">
				<button
					type="button"
					className="btn btn-ghost"
					onClick={() => copy(text)}
				>
					{isCopied ? "Copied" : "Copy"}
				</button>
				<button type="button" className="btn btn-ghost" onClick={download}>
					Download
				</button>
			</div>
			<button
				type="button"
				className="btn btn-primary mt-5 w-full"
				onClick={onDone}
			>
				I saved them
			</button>
		</div>
	);
};
