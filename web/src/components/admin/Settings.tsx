import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { ConfirmDialog } from "../ConfirmDialog";
import { Icon } from "../Icon";
import { Waiting } from "../Waiting";
import { Health } from "./Health";
import { Switch } from "./Switch";
import { Card, type SiteStatus, State, useRun } from "./shared";

export const Settings = ({ status }: { status: SiteStatus | undefined }) => {
	const health = useQuery(api.adminPanel.serviceHealth);
	if (!status) {
		return (
			<Card title="Settings">
				<Waiting label="Loading" />
			</Card>
		);
	}
	return (
		<div className="grid items-start gap-4 md:grid-cols-2">
			<div className="space-y-4">
				<SignUps status={status} />
				<ErrorReports status={status} />
				<Setup status={status} />
			</div>
			<div className="space-y-4">
				<Health health={health} status={status} />
				<Card title="Where the rest lives">
					<ul className="grid gap-x-6 text-sm sm:grid-cols-2">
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
									className="group flex items-center justify-between py-2"
								>
									<span>
										<span className="font-medium group-hover:underline">
											{name}
										</span>
										<span className="block text-xs text-[var(--muted-2)]">
											{what}
										</span>
									</span>
									<span className="text-[var(--muted-2)]">
										<Icon name="external-link" size={14} />
									</span>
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
			todo: "Your account can suspend and delete everyone, and only a password protects it. Turn it on under Account & storage, behind your initial.",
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
			todo: "Off, so one account can fill the storage you pay for. Turn them on under Storage.",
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
	const todo = steps.filter((step) => !step.isDone);
	const done = steps.filter((step) => step.isDone);
	return (
		<Card
			title="Ready for the public?"
			aside={
				todo.length ? (
					<span className="text-sm text-[var(--muted-2)]">
						{done.length} of {steps.length} done
					</span>
				) : (
					<State tone="ok">Ready</State>
				)
			}
		>
			<ul className="-my-2 divide-y divide-[var(--outline)] text-sm">
				{todo.map((step) => (
					<li key={step.name} className="py-3">
						<div className="flex items-baseline justify-between gap-4 font-medium">
							{step.name}
							{step.where ? (
								<a
									href={step.where.href}
									target="_blank"
									rel="noreferrer"
									className="whitespace-nowrap text-xs text-[var(--accent)] hover:underline"
								>
									Open {step.where.name}
								</a>
							) : null}
						</div>
						<p className="mt-1 text-[13px] text-[var(--muted-2)] [overflow-wrap:anywhere]">
							{step.todo}
						</p>
					</li>
				))}
				{done.length ? (
					<li className="flex flex-wrap gap-x-5 gap-y-1.5 py-3">
						{done.map((step) => (
							<State key={step.name} tone="ok">
								{step.name}
							</State>
						))}
					</li>
				) : null}
			</ul>
		</Card>
	);
};

const ErrorReports = ({ status }: { status: SiteStatus }) => {
	const setReportsFromAll = useMutation(api.adminPanel.setReportsFromAll);
	const { run, isBusy } = useRun();
	const [isConfirming, setIsConfirming] = useState(false);
	const change = (isOn: boolean) => {
		setIsConfirming(false);
		void run(async () => {
			await setReportsFromAll({ isOn });
			return isOn
				? "Everyone's devices report problems now."
				: "Only your devices report problems now.";
		});
	};
	return (
		<Card
			title="Error reports from everyone"
			aside={
				<span className="flex items-center gap-2.5 text-sm text-[var(--muted-2)]">
					{status.reportsFromAll ? "On" : "Off"}
					<Switch
						label="Error reports from everyone"
						isOn={status.reportsFromAll}
						isDisabled={isBusy}
						onChange={(isOn) => (isOn ? setIsConfirming(true) : change(false))}
					/>
				</span>
			}
		>
			<p className="text-sm text-[var(--muted)]">
				{status.reportsFromAll
					? "Problems and speed on everyone's devices are under Errors."
					: "Only problems and speed on your own devices are under Errors."}
			</p>
			{isConfirming ? (
				<ConfirmDialog
					title="Collect from everyone?"
					message="The privacy policy promises people an email before their data is used in a new way. Have you told everyone who has an account?"
					confirmLabel="Yes, turn it on"
					onConfirm={() => change(true)}
					onCancel={() => setIsConfirming(false)}
				/>
			) : null}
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
				<span className="flex items-center gap-2.5 text-sm text-[var(--muted-2)]">
					{status.signupsOpen ? "Open" : "Closed"}
					<Switch
						label="Sign-ups"
						isOn={status.signupsOpen}
						isDisabled={isBusy}
						onChange={(open) => (open ? setIsConfirming(true) : change(false))}
					/>
				</span>
			}
		>
			<p className="text-sm text-[var(--muted)]">
				{status.signupsOpen
					? "Anyone can make an account."
					: "Only people you invite can get an account."}
			</p>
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
