import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { formatStorage } from "../../lib/quotaErrors";
import { ConfirmDialog } from "../ConfirmDialog";
import { Icon } from "../Icon";
import { Health } from "./Health";
import { Badge, Card, Quiet, type SiteStatus, useRun } from "./shared";

export const Settings = ({ status }: { status: SiteStatus | undefined }) => {
	const health = useQuery(api.adminPanel.serviceHealth);
	if (!status) {
		return (
			<Card title="Settings">
				<Quiet>Loading…</Quiet>
			</Card>
		);
	}
	return (
		<div className="grid items-start gap-4 md:grid-cols-2">
			<div className="space-y-4">
				<SignUps status={status} />
				<Setup status={status} />
			</div>
			<div className="space-y-4">
				<Health health={health} status={status} />
				<Card title="Storage">
					<dl className="divide-y divide-[var(--outline)] text-sm">
						{[
							["Free accounts", formatStorage(status.freeLimitBytes)],
							["Supporters", formatStorage(status.supporterLimitBytes)],
							["Limits", status.storageLimitsOn ? "On" : "Off"],
						].map(([label, value]) => (
							<div key={label} className="flex justify-between py-2">
								<dt className="text-[var(--muted-2)]">{label}</dt>
								<dd>{value}</dd>
							</div>
						))}
					</dl>
				</Card>
				<Card title="Where the rest lives">
					<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
						{[
							PLACES.convex,
							PLACES.resend,
							polarPlace(status),
							PLACES.cloudflare,
						].map(({ name, what, href }) => (
							<li key={name}>
								<a
									href={href}
									target="_blank"
									rel="noreferrer"
									className="flex items-center justify-between py-2.5 hover:text-[var(--accent)]"
								>
									<span>
										{name}
										<span className="ml-2 text-[var(--muted-2)]">{what}</span>
									</span>
									<Icon name="external-link" size={14} />
								</a>
							</li>
						))}
					</ul>
				</Card>
			</div>
		</div>
	);
};

type Place = { name: string; what: string; href: string };

const PLACES = {
	convex: {
		name: "Convex",
		what: "Database, logs and secrets",
		href: "https://dashboard.convex.dev",
	},
	resend: {
		name: "Resend",
		what: "Email",
		href: "https://resend.com/webhooks",
	},
	cloudflare: {
		name: "Cloudflare",
		what: "Website and book files",
		href: "https://dash.cloudflare.com",
	},
};

const polarPlace = (status: SiteStatus): Place => ({
	name: "Polar",
	what: "Payments",
	href: ["live", "incomplete"].includes(status.payments)
		? "https://polar.sh/dashboard"
		: "https://sandbox.polar.sh/dashboard",
});

const Setup = ({ status }: { status: SiteStatus }) => {
	const steps: {
		name: string;
		isDone: boolean;
		todo: string;
		where?: Place;
	}[] = [
		{
			name: "Two-step sign-in for you",
			isDone: status.ownerHasTwoStep,
			todo: "Your account can suspend and delete everyone, and only a password protects it. Turn it on in your library, under Account & storage.",
		},
		{
			name: "Email",
			isDone: status.emailConfigured,
			todo: "Set RESEND_API_KEY in Convex. Without it nobody can be invited or reset a password.",
			where: PLACES.convex,
		},
		{
			name: "Bounce reports",
			isDone: status.bounceReportsOn,
			todo: "Add a webhook in Resend and put its secret in Convex as RESEND_WEBHOOK_SECRET. Then you see which emails never arrived.",
			where: PLACES.resend,
		},
		{
			name: "Email confirmation",
			isDone: status.emailConfirmationRequired,
			todo: "Not required yet, so people can sign up with an address that isn't theirs. Set REQUIRE_EMAIL_VERIFICATION to true in Convex. Anyone unconfirmed then has to confirm at their next sign-in.",
			where: PLACES.convex,
		},
		{
			name: "Storage limits",
			isDone: status.storageLimitsOn,
			todo: "Off, so one account can fill the storage you pay for. Set QUOTA_ENFORCED to 1 in Convex.",
			where: PLACES.convex,
		},
		{
			name: "Payments",
			isDone: status.payments === "live",
			todo:
				status.payments === "test"
					? "In test mode, so nobody can really pay for more storage."
					: `Not finished, so nobody can pay for more storage. Convex still needs ${status.missingBillingSettings.join(", ")}.`,
			where: polarPlace(status),
		},
	];
	const left = steps.filter((step) => !step.isDone).length;
	return (
		<Card
			title="Ready for the public?"
			aside={
				<Badge tone={left ? "danger" : "ok"}>
					{left ? `${left} left` : "Ready"}
				</Badge>
			}
		>
			<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
				{steps.map((step) => (
					<li key={step.name} className="py-2.5">
						<div className="flex items-center justify-between gap-4">
							<span>{step.name}</span>
							<Badge tone={step.isDone ? "ok" : "danger"}>
								{step.isDone ? "Done" : "To do"}
							</Badge>
						</div>
						{step.isDone ? null : (
							<p className="mt-1 text-xs text-[var(--muted-2)]">
								{step.todo}{" "}
								{step.where ? (
									<a
										href={step.where.href}
										target="_blank"
										rel="noreferrer"
										className="whitespace-nowrap text-[var(--accent)] hover:underline"
									>
										Open {step.where.name}
									</a>
								) : null}
							</p>
						)}
					</li>
				))}
			</ul>
		</Card>
	);
};

const SignUps = ({ status }: { status: SiteStatus }) => {
	const setSignupsOpen = useMutation(api.adminPanel.setSignupsOpen);
	const { run, isBusy } = useRun();
	const [isConfirming, setIsConfirming] = useState(false);
	const change = (open: boolean) => {
		setIsConfirming(false);
		void run(async () => {
			await setSignupsOpen({ open });
			return open ? "Sign-ups are open." : "Sign-ups are closed.";
		});
	};
	// Not a block: with friends signing up for an evening these may be fine.
	const warnings = [
		status.emailConfigured
			? null
			: "Email isn't set up, so nobody could reset a forgotten password.",
		status.storageLimitsOn
			? null
			: "Storage limits are off, so one account could fill the storage you pay for.",
		status.payments !== "live" && status.storageLimitsOn
			? "People who fill their free storage can't pay for more, because payments aren't live."
			: null,
		status.emailConfirmationRequired
			? null
			: "Anyone can sign up with an email address that isn't theirs, because confirming it isn't required.",
	].filter((text) => text !== null);

	return (
		<Card
			title="Sign-ups"
			aside={
				<Badge tone={status.signupsOpen ? "ok" : "plain"}>
					{status.signupsOpen ? "Open" : "Closed"}
				</Badge>
			}
		>
			<p className="text-sm text-[var(--muted)]">
				{status.signupsOpen
					? "Anyone can make an account."
					: "Only people you invite can get an account."}
			</p>
			<button
				type="button"
				className="btn btn-ghost mt-4 text-xs"
				disabled={isBusy}
				onClick={() =>
					status.signupsOpen ? change(false) : setIsConfirming(true)
				}
			>
				{status.signupsOpen ? "Close sign-ups" : "Open sign-ups"}
			</button>
			{isConfirming ? (
				<ConfirmDialog
					title="Open sign-ups?"
					message={[
						"Anyone will be able to make an account.",
						...warnings,
					].join(" ")}
					confirmLabel="Open sign-ups"
					onConfirm={() => change(true)}
					onCancel={() => setIsConfirming(false)}
				/>
			) : null}
		</Card>
	);
};
