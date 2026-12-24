import { useAction, useMutation } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { ConfirmDialog } from "../ConfirmDialog";
import { errorText, plural, useRun } from "./shared";

type BulkAction = {
	label: string;
	danger?: boolean;
	// Which of the selected accounts it makes sense for.
	appliesTo: (account: AdminAccount) => boolean;
	message: string;
	// Throws, or returns why nothing happened.
	run: (account: AdminAccount) => Promise<string | null>;
};

/** One thing done to several accounts, one at a time, with every failure named. */
export const BulkActions = ({
	selected,
	onDone,
}: {
	selected: AdminAccount[];
	onDone: () => void;
}) => {
	const sendPasswordLink = useAction(api.adminPanel.sendPasswordLink);
	const sendConfirmation = useAction(api.adminPanel.sendConfirmation);
	const setFreeSupporter = useMutation(api.adminPanel.setFreeSupporter);
	const setSuspended = useMutation(api.adminPanel.setSuspended);
	const { run, isBusy } = useRun();
	const [chosen, setChosen] = useState<BulkAction | null>(null);
	const [doneCount, setDoneCount] = useState(0);

	const emailResult = (result: "sent" | "failed" | "emailNotSetUp") =>
		result === "sent"
			? null
			: result === "failed"
				? "the email couldn't be sent"
				: "email isn't set up";
	const actions: BulkAction[] = [
		{
			label: "Send invite again",
			appliesTo: (a) => a.isInvitePending,
			message: "Each gets the invite email again, with a new 7-day link.",
			run: async ({ id }) => emailResult(await sendPasswordLink({ id })),
		},
		{
			label: "Send confirmation email",
			appliesTo: (a) => !a.emailConfirmed,
			message: "Each gets a link that confirms their address. It works a day.",
			run: async ({ id }) => emailResult(await sendConfirmation({ id })),
		},
		{
			label: "Give free Supporter",
			appliesTo: (a) => !a.hasFreeSupporter,
			message: "They get the Supporter plan without paying.",
			run: async ({ id }) => {
				await setFreeSupporter({ id, free: true });
				return null;
			},
		},
		{
			label: "Suspend",
			danger: true,
			appliesTo: (a) => !a.isSuspended && !a.isAdmin,
			message:
				"They're signed out and can't sign in, add books or sync until you lift it. Nothing is deleted. Subscriptions keep charging, so check Polar.",
			run: async ({ id }) => {
				await setSuspended({ id, suspended: true });
				return null;
			},
		},
	];

	const targetsOf = (action: BulkAction) => selected.filter(action.appliesTo);
	const start = (action: BulkAction) => {
		const targets = targetsOf(action);
		setChosen(null);
		setDoneCount(0);
		void run(async () => {
			const failures: string[] = [];
			for (const account of targets) {
				try {
					const problem = await action.run(account);
					if (problem) {
						failures.push(`${account.email}: ${problem}`);
					}
				} catch (err) {
					failures.push(`${account.email}: ${errorText(err)}`);
				}
				setDoneCount((count) => count + 1);
			}
			onDone();
			const succeeded = targets.length - failures.length;
			const summary = `${action.label}: done for ${plural(succeeded, "account")}.`;
			return failures.length === 0
				? summary
				: {
						kind: "error",
						text: `${summary} Not for ${failures.join("; ")}.`,
					};
		});
	};

	return (
		<div className="mt-3 flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] bg-[var(--surface-2)] px-4 py-2.5 text-sm">
			<span className="mr-2" aria-live="polite">
				{isBusy
					? `Working, ${doneCount} done…`
					: `${plural(selected.length, "account")} selected`}
			</span>
			{actions.map((action) => {
				const count = targetsOf(action).length;
				return count === 0 ? null : (
					<button
						key={action.label}
						type="button"
						className={`btn text-xs ${action.danger ? "btn-danger" : "btn-ghost"}`}
						disabled={isBusy}
						onClick={() => setChosen(action)}
					>
						{action.label} ({count})
					</button>
				);
			})}
			<button
				type="button"
				className="ml-auto text-xs text-[var(--muted-2)] hover:text-[var(--ink)] hover:underline"
				disabled={isBusy}
				onClick={onDone}
			>
				Clear selection
			</button>
			{chosen ? (
				<ConfirmDialog
					title={`${chosen.label} for ${plural(targetsOf(chosen).length, "account")}?`}
					message={chosen.message}
					confirmLabel={chosen.label}
					danger={chosen.danger}
					onCancel={() => setChosen(null)}
					onConfirm={() => start(chosen)}
				/>
			) : null}
		</div>
	);
};
