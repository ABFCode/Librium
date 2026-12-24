import { Link } from "@tanstack/react-router";
import { useAction, useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { formatStorage } from "../../lib/quotaErrors";
import { ConfirmDialog } from "../ConfirmDialog";
import { Icon } from "../Icon";
import { Waiting } from "../Waiting";
import { ChangeLimit } from "./accountActions";
import { utcDate } from "./periods";
import { inUnit, type Size, SizeField, sizeInMb } from "./SizeField";
import { StorageChart } from "./StorageChart";
import { Switch } from "./Switch";
import {
	AccountLink,
	type AccountList,
	Card,
	DAY_MS,
	formatDateTime,
	Meter,
	plural,
	Quiet,
	realName,
	type ServiceHealth,
	type SiteStatus,
	storedShare,
	useRun,
} from "./shared";

const MB = 1024 * 1024;
const SHOWN = 8;
// Fewer days than this make a dot, not a trend.
const CHART_DAYS = 3;

export const Storage = ({
	accounts,
	status,
}: {
	accounts: AccountList;
	status: SiteStatus | undefined;
}) => {
	const health = useQuery(api.adminPanel.serviceHealth);
	if (!health || !status || !accounts.isLoaded) {
		return (
			<Card title="Storage">
				<Waiting label="Loading" />
			</Card>
		);
	}
	return (
		<div className="space-y-4">
			<Summary accounts={accounts.all} days={health.storage} />
			<div className="grid gap-4 md:grid-cols-5">
				<div className="md:col-span-3">
					<Limits
						// Starts over from what was saved, here or in another window.
						key={`${status.storageLimitsOn} ${status.freeLimitBytes} ${status.supporterLimitBytes}`}
						accounts={accounts.all}
						status={status}
					/>
				</div>
				<div className="md:col-span-2">
					<CleanUp accounts={accounts.all} jobs={health.jobs} />
				</div>
			</div>
			<People accounts={accounts.all} limitsOn={status.storageLimitsOn} />
		</div>
	);
};

const Summary = ({
	accounts,
	days,
}: {
	accounts: AdminAccount[];
	days: ServiceHealth["storage"];
}) => {
	const booksOf = (plan: AdminAccount["plan"]) =>
		accounts
			.filter((account) => account.plan === plan)
			.reduce((total, account) => total + account.usedBytes, 0);
	const latest = days[days.length - 1];
	const parts = [
		{
			name: "Supporters' books",
			bytes: booksOf("supporter"),
			color: "var(--chart)",
		},
		{
			name: "Free accounts' books",
			bytes: booksOf("free"),
			color: "var(--chart-2)",
		},
		{
			name: "Covers",
			bytes: latest?.coverBytes ?? 0,
			color: "var(--chart-3)",
			isUnknown: latest?.coverBytes === undefined,
		},
	];
	const total = parts.reduce((sum, part) => sum + part.bytes, 0);
	const monthAgo = days.find((day) => day.day >= Date.now() - 31 * DAY_MS);
	const growth = latest && monthAgo ? latest.bytes - monthAgo.bytes : 0;
	const hasChart = days.length >= CHART_DAYS;

	return (
		<section className="surface p-5" aria-label="Stored">
			<div
				className={
					hasChart
						? "grid gap-x-10 gap-y-6 md:grid-cols-[minmax(0,15rem)_1fr]"
						: ""
				}
			>
				<div>
					<h2 className="font-[family-name:var(--font-body)] text-sm text-[var(--muted-2)]">
						Stored
					</h2>
					<p className="mt-1 text-5xl font-semibold tracking-tight">
						{formatStorage(total)}
					</p>
					<p className="mt-2 text-sm text-[var(--muted)]">
						{hasChart && monthAgo
							? `${growth < 0 ? "Down" : "Up"} ${formatStorage(Math.abs(growth))} since ${utcDate(monthAgo.day)}`
							: `In ${plural(
									accounts.reduce((sum, a) => sum + a.bookCount, 0),
									"book",
								)}. A chart appears after a few days of measuring.`}
					</p>
				</div>
				{hasChart ? <StorageChart days={days} /> : null}
			</div>
			<Breakdown parts={parts} total={total} />
		</section>
	);
};

const Breakdown = ({
	parts,
	total,
}: {
	parts: {
		name: string;
		bytes: number;
		color: string;
		isUnknown?: boolean;
	}[];
	total: number;
}) => (
	<div className="mt-6">
		<div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
			{total === 0 ? (
				<div className="w-full bg-[var(--surface-3)]" />
			) : (
				parts
					.filter((part) => part.bytes > 0)
					.map((part) => (
						<div
							key={part.name}
							title={`${part.name}: ${formatStorage(part.bytes)}`}
							// Small, but never too small to see.
							className="min-w-1"
							style={{
								background: part.color,
								flexGrow: part.bytes / total,
								flexBasis: 0,
							}}
						/>
					))
			)}
		</div>
		<ul className="mt-3 flex flex-wrap gap-x-8 gap-y-1.5 text-sm">
			{parts.map((part) => (
				<li key={part.name} className="flex items-center gap-2">
					<span
						aria-hidden="true"
						className="h-2.5 w-2.5 rounded-sm"
						style={{ background: part.color }}
					/>
					<span className="text-[var(--muted)]">{part.name}</span>
					<span className="font-medium">
						{part.isUnknown
							? "Not measured yet"
							: part.bytes
								? formatStorage(part.bytes)
								: "None"}
					</span>
				</li>
			))}
		</ul>
	</div>
);

const Limits = ({
	accounts,
	status,
}: {
	accounts: AdminAccount[];
	status: SiteStatus;
}) => {
	const setStorageLimits = useMutation(api.adminPanel.setStorageLimits);
	const { run, isBusy } = useRun();
	const saved = {
		isOn: status.storageLimitsOn,
		free: inUnit(status.freeLimitBytes),
		supporter: inUnit(status.supporterLimitBytes),
	};
	const [isOn, setIsOn] = useState(saved.isOn);
	const [free, setFree] = useState<Size>(saved.free);
	const [supporter, setSupporter] = useState<Size>(saved.supporter);
	const [isConfirming, setIsConfirming] = useState(false);
	const freeMb = sizeInMb(free);
	const supporterMb = sizeInMb(supporter);
	const isValid = freeMb !== null && supporterMb !== null;
	const isChanged =
		isOn !== saved.isOn ||
		freeMb !== sizeInMb(saved.free) ||
		supporterMb !== sizeInMb(saved.supporter);
	const onPlan = (plan: AdminAccount["plan"]) =>
		accounts.filter((account) => account.plan === plan && !account.hasOwnLimit);
	const overOf = (plan: AdminAccount["plan"], mb: number | null) =>
		mb === null
			? 0
			: onPlan(plan).filter((account) => account.usedBytes > mb * MB).length;
	const hintOf = (plan: AdminAccount["plan"], mb: number | null) => {
		const over = overOf(plan, mb);
		return `${plural(onPlan(plan).length, "account")}${over ? `, ${over} over` : ""}`;
	};
	const over = isOn
		? overOf("free", freeMb) + overOf("supporter", supporterMb)
		: 0;

	const reset = () => {
		setIsOn(saved.isOn);
		setFree(saved.free);
		setSupporter(saved.supporter);
	};
	const save = () => {
		setIsConfirming(false);
		if (!isValid) {
			return;
		}
		void run(async () => {
			await setStorageLimits({ isOn, freeMb, supporterMb });
			return isOn ? "Storage limits saved." : "Storage limits are off.";
		});
	};

	return (
		<Card
			title="Limits"
			className="h-full"
			aside={
				<div className="flex items-center gap-2.5 text-sm text-[var(--muted)]">
					{isOn ? "On" : "Off"}
					<Switch label="Storage limits" isOn={isOn} onChange={setIsOn} />
				</div>
			}
		>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					if (over > 0 || !isOn) {
						setIsConfirming(true);
					} else {
						save();
					}
				}}
			>
				<div className="grid gap-4 sm:grid-cols-2">
					<SizeField
						label="Free accounts"
						hint={hintOf("free", freeMb)}
						value={free}
						onChange={setFree}
						isDisabled={!isOn}
					/>
					<SizeField
						label="Supporters"
						hint={hintOf("supporter", supporterMb)}
						value={supporter}
						onChange={setSupporter}
						isDisabled={!isOn}
					/>
				</div>
				{isChanged ? (
					<div className="mt-4 flex justify-end gap-2">
						<button
							type="button"
							className="btn btn-ghost text-xs"
							onClick={reset}
						>
							Cancel
						</button>
						<button
							type="submit"
							className="btn btn-primary text-xs"
							disabled={isBusy || !isValid}
						>
							Save limits
						</button>
					</div>
				) : (
					<p className="mt-4 text-xs text-[var(--muted-2)]">
						{isOn
							? "Someone over their limit keeps every book, but can't add more."
							: "Limits are off, so one account can fill the storage you pay for."}
					</p>
				)}
			</form>
			{isConfirming ? (
				<ConfirmDialog
					title={isOn ? "Save these limits?" : "Turn limits off?"}
					message={
						isOn
							? `${plural(over, "account")} will be over. They keep every book, but can't add more until they delete some or get more room.`
							: "One account could then fill the storage you pay for."
					}
					confirmLabel={isOn ? "Save limits" : "Turn off"}
					danger={!isOn}
					onCancel={() => setIsConfirming(false)}
					onConfirm={save}
				/>
			) : null}
		</Card>
	);
};

const CleanUp = ({
	accounts,
	jobs,
}: {
	accounts: AdminAccount[];
	jobs: ServiceHealth["jobs"];
}) => {
	const cleanUpFiles = useAction(api.adminPanel.cleanUpFiles);
	const { run, isBusy } = useRun();
	const last = jobs.find((job) => job.name === "files");
	const stuck = accounts.filter((account) => account.stuckUploads > 0);
	const stuckBooks = stuck.reduce((sum, a) => sum + a.stuckUploads, 0);
	return (
		<Card
			title="Clean up"
			className="h-full"
			aside={
				<button
					type="button"
					className="btn btn-ghost text-xs"
					disabled={isBusy}
					onClick={() =>
						void run(async () => {
							const { removed } = await cleanUpFiles({});
							return removed === 0
								? "Nothing to clean up."
								: `Removed ${plural(removed, "leftover file")}.`;
						})
					}
				>
					{isBusy ? "Working…" : "Run now"}
				</button>
			}
		>
			<p className="text-sm text-[var(--muted)]">
				Every morning, files no book uses are removed.
			</p>
			<p className="mt-1 text-xs text-[var(--muted-2)]">
				{last
					? `${last.note}, ${formatDateTime(last.finishedAt)}`
					: "Not run yet"}
			</p>
			{stuckBooks > 0 ? (
				<details className="group mt-4 border-t border-[var(--outline)] pt-3 text-sm">
					<summary className="flex cursor-pointer list-none items-center justify-between">
						{plural(stuckBooks, "upload")} never finished
						<span className="text-[var(--muted-2)] transition-transform group-open:rotate-90">
							<Icon name="chevron-right" />
						</span>
					</summary>
					<ul className="mt-2 space-y-1.5">
						{stuck.map((account) => (
							<li key={account.id} className="flex justify-between gap-4">
								<AccountLink account={account} />
								<span className="shrink-0 text-[var(--muted-2)]">
									{account.stuckUploads}
								</span>
							</li>
						))}
					</ul>
					<p className="mt-2 text-xs text-[var(--muted-2)]">
						They finish when that person opens Librium on the same device, which
						may hold the only copy. So they can't be removed here.
					</p>
				</details>
			) : null}
		</Card>
	);
};

const People = ({
	accounts,
	limitsOn,
}: {
	accounts: AdminAccount[];
	limitsOn: boolean;
}) => {
	const people = accounts
		.filter((account) => account.usedBytes > 0 || account.hasOwnLimit)
		.sort((a, b) => b.usedBytes - a.usedBytes);
	return (
		<Card
			title="Who uses the most"
			aside={
				<Link
					to="/admin"
					search={{ tab: "accounts", sort: "stored" }}
					className="text-sm text-[var(--muted-2)] hover:text-[var(--ink)] hover:underline"
				>
					All accounts
				</Link>
			}
		>
			{people.length === 0 ? (
				<Quiet>Nothing is stored yet.</Quiet>
			) : (
				<ul className="-my-3 divide-y divide-[var(--outline)]">
					{people.slice(0, SHOWN).map((account) => (
						<li
							key={account.id}
							className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)_auto]"
						>
							<div className="min-w-0 text-sm">
								<AccountLink account={account} className="font-medium" />
								<div className="text-xs text-[var(--muted-2)]">
									{[
										realName(account),
										account.plan === "supporter" ? "Supporter" : "Free",
									]
										.filter(Boolean)
										.join(" · ")}
								</div>
							</div>
							<div className="order-3 col-span-2 md:order-none md:col-span-1">
								<div className="mb-1.5 flex justify-between text-xs">
									<span className="font-medium">
										{formatStorage(account.usedBytes)}
									</span>
									{limitsOn ? (
										<span className="text-[var(--muted-2)]">
											of {formatStorage(account.limitBytes)}
											{account.hasOwnLimit ? ", their own limit" : ""}
										</span>
									) : null}
								</div>
								{limitsOn ? <Meter share={storedShare(account)} /> : null}
							</div>
							<ChangeLimit account={account} />
						</li>
					))}
				</ul>
			)}
		</Card>
	);
};
