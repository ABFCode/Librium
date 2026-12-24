import { useAction, useMutation } from "convex/react";
import { useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { useDismissable } from "../../hooks/useDismissable";
import { formatStorage } from "../../lib/quotaErrors";
import { ConfirmDialog } from "../ConfirmDialog";
import { Icon } from "../Icon";
import { Modal } from "../Modal";
import { inUnit, type Size, SizeField, sizeInMb } from "./SizeField";
import { type Notice, plural, useRun } from "./shared";

type Dialog =
	| "limit"
	| "link"
	| "twoStep"
	| "confirmEmail"
	| "delete"
	| "removeFree"
	| "suspend"
	| "signOut";

type ActionKey = Dialog | "giveFree" | "lift";

type Item = {
	key: ActionKey;
	label: string;
	danger?: boolean;
	onSelect: () => void;
};

const notSent = (result: "failed" | "emailNotSetUp"): Notice => ({
	kind: "error",
	text:
		result === "failed"
			? "The email couldn't be sent. Try again in a minute."
			: "Email isn't set up, so nothing was sent.",
});

/** Everything that can be done to one account, with its confirmations. */
const useAccountActions = (account: AdminAccount) => {
	const sendPasswordLink = useAction(api.adminPanel.sendPasswordLink);
	const sendConfirmation = useAction(api.adminPanel.sendConfirmation);
	const turnOffTwoStep = useMutation(api.adminPanel.turnOffTwoStep);
	const setAccountLimit = useMutation(api.adminPanel.setAccountLimit);
	const deleteAccount = useMutation(api.adminPanel.deleteAccount);
	const setFreeSupporter = useMutation(api.adminPanel.setFreeSupporter);
	const setSuspended = useMutation(api.adminPanel.setSuspended);
	const signOutEverywhere = useMutation(api.adminPanel.signOutEverywhere);
	const { run, isBusy } = useRun();
	const [dialog, setDialog] = useState<Dialog | null>(null);
	const { id, email } = account;

	const items: Item[] = [
		{
			key: "link",
			label: account.isInvitePending
				? "Send invite again…"
				: "Send password link…",
			onSelect: () => setDialog("link"),
		},
		account.hasFreeSupporter
			? {
					key: "removeFree",
					label: "Remove free Supporter…",
					onSelect: () => setDialog("removeFree"),
				}
			: {
					key: "giveFree",
					label: "Give free Supporter",
					onSelect: () =>
						void run(async () => {
							await setFreeSupporter({ id, free: true });
							return `${email} is now a Supporter for free.`;
						}),
				},
	];
	if (!account.emailConfirmed) {
		items.unshift({
			key: "confirmEmail",
			label: "Send confirmation email…",
			onSelect: () => setDialog("confirmEmail"),
		});
	}
	items.push({
		key: "limit",
		label: "Change storage limit…",
		onSelect: () => setDialog("limit"),
	});
	if (!account.isInvitePending) {
		items.push({
			key: "signOut",
			label: "Sign out everywhere…",
			onSelect: () => setDialog("signOut"),
		});
	}
	if (account.hasTwoStep && !account.isAdmin) {
		items.push({
			key: "twoStep",
			label: "Turn off two-step sign-in…",
			onSelect: () => setDialog("twoStep"),
		});
	}
	if (!account.isAdmin) {
		items.push(
			account.isSuspended
				? {
						key: "lift",
						label: "Lift suspension",
						onSelect: () =>
							void run(async () => {
								await setSuspended({ id, suspended: false });
								return `${email} can sign in again.`;
							}),
					}
				: {
						key: "suspend",
						label: "Suspend account…",
						danger: true,
						onSelect: () => setDialog("suspend"),
					},
			{
				key: "delete",
				label: "Delete account…",
				danger: true,
				onSelect: () => setDialog("delete"),
			},
		);
	}

	const billingWarning = account.hasPaidSupporter
		? "Their subscription keeps charging them, so cancel it in Polar first."
		: account.isBillingUnknown
			? "Their plan couldn't be looked up. Check Polar for a subscription first, because it would keep charging them."
			: "";
	const confirm = (work: Parameters<typeof run>[0]) => () => {
		setDialog(null);
		void run(work);
	};
	const onCancel = () => setDialog(null);
	const dialogs = (
		<>
			{dialog === "link" ? (
				<ConfirmDialog
					title={
						account.isInvitePending
							? "Send the invite again?"
							: "Send a password link?"
					}
					message={
						account.isInvitePending
							? `${email} hasn't chosen a password yet. They'll get the invite email again, with a new link that works for 7 days.`
							: `${email} will get an email with a link to choose a new password. Their current password keeps working until they do.`
					}
					confirmLabel={account.isInvitePending ? "Send invite" : "Send link"}
					onCancel={onCancel}
					onConfirm={confirm(async () => {
						const result = await sendPasswordLink({ id });
						if (result !== "sent") {
							return notSent(result);
						}
						return account.isInvitePending
							? `Sent the invite to ${email} again.`
							: `Sent a password link to ${email}.`;
					})}
				/>
			) : null}
			{dialog === "confirmEmail" ? (
				<ConfirmDialog
					title="Send the confirmation email?"
					message={`${email} will get a link that confirms the address is theirs. It works for a day.`}
					confirmLabel="Send email"
					onCancel={onCancel}
					onConfirm={confirm(async () => {
						const result = await sendConfirmation({ id });
						return result === "sent"
							? `Sent a confirmation email to ${email}.`
							: notSent(result);
					})}
				/>
			) : null}
			{dialog === "removeFree" ? (
				<ConfirmDialog
					title="Remove free Supporter?"
					message={
						account.hasPaidSupporter
							? `${email} also has a subscription, so they stay a Supporter through that.`
							: `${email} goes back to the free plan. Their books all stay, but they can't add more while they're over its limit.`
					}
					confirmLabel="Remove"
					onCancel={onCancel}
					onConfirm={confirm(async () => {
						await setFreeSupporter({ id, free: false });
						return `Removed free Supporter from ${email}.`;
					})}
				/>
			) : null}
			{dialog === "limit" ? (
				<LimitDialog
					account={account}
					onCancel={onCancel}
					onSave={(mb) =>
						confirm(async () => {
							await setAccountLimit({ id, mb });
							return limitChanged(email, mb);
						})()
					}
				/>
			) : null}
			{dialog === "twoStep" ? (
				<ConfirmDialog
					title="Turn off two-step sign-in?"
					message={`Do this only if you're sure it's really them asking, for instance because they wrote from ${email}. After this, the password alone gets into the account.`}
					confirmLabel="Turn off"
					danger
					onCancel={onCancel}
					onConfirm={confirm(async () => {
						await turnOffTwoStep({ id });
						return `Turned off two-step sign-in for ${email}.`;
					})}
				/>
			) : null}
			{dialog === "signOut" ? (
				<ConfirmDialog
					title="Sign out everywhere?"
					message={`${account.isAdmin ? "You" : email} will have to sign in again on every device${account.isAdmin ? ", this one included" : ""}. The password stays the same.`}
					confirmLabel="Sign out"
					onCancel={onCancel}
					onConfirm={confirm(async () => {
						await signOutEverywhere({ id });
						return `Signed ${email} out everywhere.`;
					})}
				/>
			) : null}
			{dialog === "suspend" ? (
				<SuspendDialog
					message={`${email} is signed out and can't sign in, add books or sync until you lift it. Nothing is deleted. ${billingWarning}`}
					onCancel={onCancel}
					onConfirm={(reason) =>
						confirm(async () => {
							await setSuspended({ id, suspended: true, reason });
							return `Suspended ${email}.`;
						})()
					}
				/>
			) : null}
			{dialog === "delete" ? (
				<ConfirmDialog
					title="Delete this account?"
					message={`This permanently deletes ${email}, their ${plural(account.bookCount, "book")} and all reading progress. It can't be undone. ${billingWarning}`}
					confirmLabel="Delete account"
					danger
					requireText={email}
					onCancel={onCancel}
					onConfirm={confirm(async () => {
						await deleteAccount({ id });
						return `Deleted ${email}. Their books are being removed.`;
					})}
				/>
			) : null}
		</>
	);
	return { items, dialogs, isBusy };
};

/** Straight from a list of who stores what. */
export const ChangeLimit = ({
	account,
	className = "text-sm",
}: {
	account: AdminAccount;
	className?: string;
}) => {
	const setAccountLimit = useMutation(api.adminPanel.setAccountLimit);
	const { run, isBusy } = useRun();
	const [isOpen, setIsOpen] = useState(false);
	return (
		<>
			<button
				type="button"
				className={`whitespace-nowrap text-[var(--muted-2)] underline-offset-4 hover:text-[var(--ink)] hover:underline ${className}`}
				disabled={isBusy}
				onClick={() => setIsOpen(true)}
			>
				Change limit
				<span className="sr-only"> of {account.email}</span>
			</button>
			{isOpen ? (
				<LimitDialog
					account={account}
					onCancel={() => setIsOpen(false)}
					onSave={(mb) => {
						setIsOpen(false);
						void run(async () => {
							await setAccountLimit({ id: account.id, mb });
							return limitChanged(account.email, mb);
						});
					}}
				/>
			) : null}
		</>
	);
};

const limitChanged = (email: string, mb: number | null): string =>
	mb === null
		? `${email} is back on the limit of their plan.`
		: `Changed the storage limit of ${email}.`;

const LimitDialog = ({
	account,
	onCancel,
	onSave,
}: {
	account: AdminAccount;
	onCancel: () => void;
	onSave: (mb: number | null) => void;
}) => {
	const [size, setSize] = useState<Size>(inUnit(account.limitBytes));
	const mb = sizeInMb(size);
	return (
		<Modal
			label="Change storage limit"
			onClose={onCancel}
			panelClassName="surface w-full max-w-sm p-6"
		>
			<h2 className="text-xl">Change storage limit</h2>
			<p className="mt-2 text-sm text-[var(--muted)]">
				<span className="[overflow-wrap:anywhere]">{account.email}</span> stores{" "}
				{formatStorage(account.usedBytes)}. A limit of their own replaces their
				plan's, even if the plan changes.
			</p>
			<form
				className="mt-4"
				onSubmit={(event) => {
					event.preventDefault();
					if (mb !== null) {
						onSave(mb);
					}
				}}
			>
				<SizeField
					label="Limit"
					hint={
						mb !== null && mb * 1024 * 1024 < account.usedBytes
							? "Less than they store. They keep every book, but can't add more."
							: undefined
					}
					value={size}
					onChange={setSize}
				/>

				<div className="mt-5 flex flex-wrap justify-end gap-2">
					{account.hasOwnLimit ? (
						<button
							type="button"
							className="btn btn-ghost mr-auto"
							onClick={() => onSave(null)}
						>
							Use plan limit
						</button>
					) : null}
					<button type="button" className="btn btn-ghost" onClick={onCancel}>
						Cancel
					</button>
					<button
						type="submit"
						className="btn btn-primary"
						disabled={mb === null}
					>
						Save
					</button>
				</div>
			</form>
		</Modal>
	);
};

const SuspendDialog = ({
	message,
	onCancel,
	onConfirm,
}: {
	message: string;
	onCancel: () => void;
	onConfirm: (reason: string) => void;
}) => {
	const [reason, setReason] = useState("");
	return (
		<Modal
			label="Suspend this account?"
			onClose={onCancel}
			panelClassName="surface w-full max-w-sm p-6"
		>
			<h2 className="text-xl">Suspend this account?</h2>
			<p className="mt-2 text-sm text-[var(--muted)]">{message}</p>
			<form
				className="mt-4"
				onSubmit={(event) => {
					event.preventDefault();
					onConfirm(reason);
				}}
			>
				<input
					className="input"
					aria-label="Reason"
					placeholder="Reason, for you only (optional)"
					maxLength={2000}
					value={reason}
					onChange={(event) => setReason(event.target.value)}
				/>
				<div className="mt-4 flex justify-end gap-2">
					<button type="button" className="btn btn-ghost" onClick={onCancel}>
						Cancel
					</button>
					<button type="submit" className="btn btn-danger">
						Suspend
					</button>
				</div>
			</form>
		</Modal>
	);
};

export const AccountMenu = ({ account }: { account: AdminAccount }) => {
	const { items, dialogs, isBusy } = useAccountActions(account);
	const [isOpen, setIsOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	useDismissable(ref, isOpen, () => setIsOpen(false));
	return (
		// The table cell aligns right, which the menu and dialogs must not inherit.
		<div className="relative inline-block text-left" ref={ref}>
			<button
				ref={triggerRef}
				type="button"
				className="icon-btn"
				aria-expanded={isOpen}
				disabled={isBusy}
				onClick={() => setIsOpen((open) => !open)}
			>
				<span className="sr-only">Actions for {account.email}</span>
				<Icon name="dots-vertical" />
			</button>
			{isOpen ? (
				<div className="menu absolute top-full right-0 z-20 mt-1">
					{items.map((item) => (
						<button
							key={item.label}
							type="button"
							className={`menu-item whitespace-nowrap ${item.danger ? "is-danger" : ""}`}
							onClick={() => {
								// So that closing a dialog returns here, not to an item
								// that is gone.
								triggerRef.current?.focus();
								setIsOpen(false);
								item.onSelect();
							}}
						>
							{item.label}
						</button>
					))}
				</div>
			) : null}
			{dialogs}
		</div>
	);
};

/** On the account's page, each button sits next to what it changes. */
export const AccountButtons = ({
	account,
	only,
}: {
	account: AdminAccount;
	only: ActionKey[];
}) => {
	const { items, dialogs, isBusy } = useAccountActions(account);
	return (
		<div className="flex flex-wrap gap-2">
			{items
				.filter((item) => only.includes(item.key))
				.map((item) => (
					<button
						key={item.key}
						type="button"
						className={`btn whitespace-nowrap text-xs ${item.danger ? "btn-danger" : "btn-ghost"}`}
						disabled={isBusy}
						onClick={item.onSelect}
					>
						{item.label}
					</button>
				))}
			{dialogs}
		</div>
	);
};
