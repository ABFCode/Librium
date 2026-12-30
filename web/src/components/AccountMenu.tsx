import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useRef, useState, useSyncExternalStore } from "react";
import { useDismissable } from "../hooks/useDismissable";
import { authClient } from "../lib/auth-client";
import {
	canPromptInstall,
	isIosInstallCandidate,
	promptInstall,
	subscribeInstallPrompt,
} from "../lib/installPrompt";
import { setOwnWords, useOwnWords } from "../lib/openBook/ownWords";
import { SKIES, type SkyChoice, setSkyChoice, useSkyChoice } from "../lib/sky";

const AccountStorageDialog = lazy(async () => ({
	default: (await import("./AccountStorageDialog")).AccountStorageDialog,
}));

const LIGHT_NAMES: Record<SkyChoice, string> = {
	auto: "Real time",
	day: "Daylight",
	night: "Lamplight",
};

type AccountMenuProps = {
	user: { email?: string | null; name?: string | null };
	showAdmin: boolean;
};

/** Everything about you and this device, behind your initial. */
export const AccountMenu = ({ user, showAdmin }: AccountMenuProps) => {
	const [isOpen, setIsOpen] = useState(false);
	const [isAccountOpen, setIsAccountOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	const choice = useSkyChoice();
	const hasOwnWords = useOwnWords();
	const installReady = useSyncExternalStore(
		subscribeInstallPrompt,
		canPromptInstall,
		() => false,
	);
	useDismissable(ref, isOpen, () => setIsOpen(false));
	const label = user.name || user.email || "Signed in";

	return (
		<div className="relative" ref={ref}>
			<button
				type="button"
				className="account-initial"
				aria-expanded={isOpen}
				onClick={() => setIsOpen((open) => !open)}
			>
				<span aria-hidden="true">{label.slice(0, 1).toUpperCase()}</span>
				<span className="sr-only">Your account</span>
			</button>
			{isOpen ? (
				<div className="menu account-menu">
					<div className="px-2.5 pt-2 pb-2.5">
						<div className="truncate font-semibold">{label}</div>
						{user.name && user.email ? (
							<div className="truncate text-[13px] text-[var(--muted-2)]">
								{user.email}
							</div>
						) : null}
					</div>
					<div className="menu-section">
						<div className="menu-heading" id="light-heading">
							Light
						</div>
						<fieldset className="light-choices" aria-labelledby="light-heading">
							{(["auto", ...SKIES] as const).map((option) => (
								<button
									key={option}
									type="button"
									aria-pressed={choice === option}
									onClick={() => setSkyChoice(option)}
								>
									<i data-light={option} />
									{LIGHT_NAMES[option]}
								</button>
							))}
						</fieldset>
						<label className="menu-item flex cursor-pointer items-start gap-2.5">
							<input
								type="checkbox"
								className="checkbox mt-0.5 shrink-0"
								checked={hasOwnWords}
								onChange={(event) => setOwnWords(event.target.checked)}
							/>
							<span>
								Show the real page in the library
								<span className="block text-[13px] text-[var(--muted-2)]">
									Anyone who sees your screen can read it.
								</span>
							</span>
						</label>
					</div>
					<div className="menu-section">
						{/* The links beside the name are hidden on phones. */}
						<Link className="menu-item block md:hidden" to="/library">
							Library
						</Link>
						{showAdmin ? (
							<Link className="menu-item block md:hidden" to="/admin">
								Admin
							</Link>
						) : null}
						<button
							type="button"
							className="menu-item"
							onClick={() => {
								setIsOpen(false);
								setIsAccountOpen(true);
							}}
						>
							Account & storage
						</button>
						{installReady ? (
							<button
								type="button"
								className="menu-item"
								onClick={() => {
									setIsOpen(false);
									void promptInstall();
								}}
							>
								Install as an app
							</button>
						) : isIosInstallCandidate() ? (
							<div className="menu-item pointer-events-none text-[var(--muted-2)]">
								To install: Share, then Add to Home Screen
							</div>
						) : null}
					</div>
					<div className="menu-section">
						<button
							type="button"
							className="menu-item"
							onClick={() => {
								// LocalDatabaseBoundary tears the account database down when
								// the session ends, on every sign-out path, not just here.
								void authClient.signOut();
							}}
						>
							Sign out
						</button>
					</div>
				</div>
			) : null}
			{isAccountOpen ? (
				<Suspense fallback={null}>
					<AccountStorageDialog onClose={() => setIsAccountOpen(false)} />
				</Suspense>
			) : null}
		</div>
	);
};
