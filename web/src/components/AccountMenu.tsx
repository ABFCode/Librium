import { Link } from "@tanstack/react-router";
import { useRef, useState, useSyncExternalStore } from "react";
import { useDismissable } from "../hooks/useDismissable";
import { authClient } from "../lib/auth-client";
import {
	canPromptInstall,
	isIosInstallCandidate,
	promptInstall,
	subscribeInstallPrompt,
} from "../lib/installPrompt";
import { PALETTES } from "../lib/landscape";
import { SKIES, type SkyChoice, setSkyChoice, useSkyChoice } from "../lib/sky";
import { AccountStorageDialog } from "./AccountStorageDialog";

const SKY_NAMES: Record<SkyChoice, string> = {
	auto: "Real time",
	dawn: "Dawn",
	day: "Day",
	dusk: "Dusk",
	night: "Night",
};

const swatch = (choice: SkyChoice): string =>
	choice === "auto"
		? `linear-gradient(90deg, ${SKIES.map((sky, i) => `${PALETTES[sky].middle} ${i * 25}% ${(i + 1) * 25}%`).join(", ")})`
		: `linear-gradient(${PALETTES[choice].top}, ${PALETTES[choice].middle} 55%, ${PALETTES[choice].hills[2]} 56%)`;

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
						<div className="menu-heading" id="sky-heading">
							Sky
						</div>
						<fieldset className="sky-choices" aria-labelledby="sky-heading">
							{(["auto", ...SKIES] as const).map((option) => (
								<button
									key={option}
									type="button"
									aria-pressed={choice === option}
									onClick={() => setSkyChoice(option)}
								>
									<i style={{ background: swatch(option) }} />
									{SKY_NAMES[option]}
								</button>
							))}
						</fieldset>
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
				<AccountStorageDialog onClose={() => setIsAccountOpen(false)} />
			) : null}
		</div>
	);
};
