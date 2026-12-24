import { Link } from "@tanstack/react-router";
import { useAction } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { formatStorage } from "../../lib/quotaErrors";
import {
	Badge,
	Card,
	DAY_MS,
	formatDateTime,
	Quiet,
	type ServiceHealth,
	type SiteStatus,
	useRun,
} from "./shared";

const JOBS = [
	{
		name: "files",
		label: "Remove leftover files",
		why: "Clears uploads no book uses, and measures storage.",
	},
	{
		name: "emails",
		label: "Delete old emails",
		why: "Sent emails hold an address and often a link.",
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
				<Quiet>Checking…</Quiet>
			</Card>
		);
	}
	const overdue = overdueJobs(health);
	const stuck = health.stuckUploads;
	const latest = health.storage[health.storage.length - 1];

	return (
		<Card
			title="Is everything working?"
			aside={
				<Badge tone={overdue.length || stuck ? "danger" : "ok"}>
					{overdue.length || stuck ? "Look below" : "Looks fine"}
				</Badge>
			}
		>
			<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
				{JOBS.map((job) => {
					const last = health.jobs.find((entry) => entry.name === job.name);
					const isOverdue = overdue.includes(job.label.toLowerCase());
					return (
						<li key={job.name} className="py-2.5">
							<div className="flex items-center justify-between gap-4">
								<span>{job.label}</span>
								<Badge tone={isOverdue ? "danger" : last ? "ok" : "plain"}>
									{isOverdue ? "Overdue" : last ? "On time" : "Not run yet"}
								</Badge>
							</div>
							<p className="mt-1 text-xs text-[var(--muted-2)]">
								{last
									? `${last.note}, ${formatDateTime(last.finishedAt)}.`
									: `${job.why} Runs every morning.`}
							</p>
						</li>
					);
				})}
				<li className="py-2.5">
					<div className="flex items-center justify-between gap-4">
						<span>Uploads</span>
						<Badge tone={stuck ? "danger" : "ok"}>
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
						</Badge>
					</div>
					<p className="mt-1 text-xs text-[var(--muted-2)]">
						Books listed for over a day whose file isn't in the cloud.
					</p>
				</li>
				<li className="py-2.5">
					<div className="flex items-center justify-between gap-4">
						<span>File storage</span>
						<span className="text-[var(--muted-2)]">
							{latest ? formatStorage(latest.bytes) : "Not measured yet"}
						</span>
					</div>
					<p className="mt-1 text-xs text-[var(--muted-2)]">
						{latest
							? `${latest.files.toLocaleString()} files on ${new Date(latest.day + DAY_MS / 2).toLocaleDateString()}. Covers included.`
							: "Measured every morning, covers included."}
					</p>
				</li>
				<li className="py-2.5">
					<div className="flex items-center justify-between gap-4">
						<span>Email</span>
						<button
							type="button"
							className="btn btn-ghost text-xs"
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
