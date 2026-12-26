import { Link } from "@tanstack/react-router";
import { useAction } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Waiting } from "../Waiting";
import {
	Card,
	formatAgo,
	type ServiceHealth,
	type SiteStatus,
	State,
	useRun,
} from "./shared";

const JOBS = [
	{
		name: "files",
		label: "Leftover files",
		why: "Clears uploads no book uses, and measures storage.",
	},
	{
		name: "emails",
		label: "Old emails",
		why: "Sent emails hold an address and often a link.",
	},
	{
		name: "reports",
		label: "Old error reports",
		why: "Kept for a month. The daily totals stay.",
	},
] as const;

// A daily job gets two hours of slack.
const OVERDUE_MS = 26 * 60 * 60 * 1000;

export const overdueJobs = (health: ServiceHealth): string[] =>
	JOBS.filter((job) => {
		const last = health.jobs.find((run) => run.name === job.name);
		return last && last.finishedAt < Date.now() - OVERDUE_MS;
	}).map((job) => job.label.toLowerCase());

export const Health = ({
	health,
	status,
}: {
	health: ServiceHealth | undefined;
	status: SiteStatus;
}) => {
	const sendTestEmail = useAction(api.adminPanel.sendTestEmail);
	const { run, isBusy } = useRun();
	if (!health) {
		return (
			<Card title="Is everything working?">
				<Waiting label="Loading" />
			</Card>
		);
	}
	const overdue = overdueJobs(health);
	const stuck = health.stuckUploads;
	const problems = overdue.length + stuck;

	return (
		<Card
			title="Is everything working?"
			aside={problems ? null : <State tone="ok">All fine</State>}
		>
			<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
				{JOBS.map((job) => {
					const last = health.jobs.find((entry) => entry.name === job.name);
					const isOverdue = overdue.includes(job.label.toLowerCase());
					return (
						<li key={job.name} className="py-2.5">
							<div className="flex items-center justify-between gap-4">
								<span>{job.label}</span>
								<State tone={isOverdue ? "danger" : last ? "ok" : "plain"}>
									{isOverdue ? "Overdue" : last ? "On time" : "Not run yet"}
								</State>
							</div>
							<p className="mt-1 text-xs text-[var(--muted-2)]">
								{last
									? `${last.note} · ${formatAgo(last.finishedAt)}`
									: `${job.why} Runs every morning.`}
							</p>
						</li>
					);
				})}
				<li className="py-2.5">
					<div className="flex items-center justify-between gap-4">
						<span>Uploads</span>
						<State tone={stuck ? "danger" : "ok"}>
							{stuck ? (
								<Link
									to="/admin"
									search={{ tab: "accounts", show: "stuck" }}
									className="hover:underline"
								>
									{stuck >= 100 ? "100 or more" : stuck} stuck
								</Link>
							) : (
								"None stuck"
							)}
						</State>
					</div>
					<p className="mt-1 text-xs text-[var(--muted-2)]">
						Books listed for over a day whose file isn't in the cloud.
					</p>
				</li>
				<li className="py-2.5">
					<div className="flex items-center justify-between gap-4">
						<span>
							Email
							<span className="mt-1 block text-xs text-[var(--muted-2)]">
								Check that Librium can still send it.
							</span>
						</span>
						<button
							type="button"
							className="btn btn-ghost shrink-0 text-xs"
							disabled={isBusy || !status.emailConfigured}
							onClick={() =>
								void run(async () => {
									const result = await sendTestEmail({});
									return result === "sent"
										? "Sent you a test email. Emails shows what became of it."
										: {
												kind: "error",
												text: "The test email couldn't be sent.",
											};
								})
							}
						>
							Send me a test
						</button>
					</div>
				</li>
			</ul>
		</Card>
	);
};
