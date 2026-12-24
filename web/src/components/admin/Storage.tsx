import { Link } from "@tanstack/react-router";
import { useAction, useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { AdminAccount } from "../../../convex/adminPanel";
import { formatStorage } from "../../lib/quotaErrors";
import { ConfirmDialog } from "../ConfirmDialog";
import { BarList } from "./charts";
import { inUnit, type Size, SizeField, sizeInMb } from "./SizeField";
import { StorageChart } from "./StorageChart";
import {
	AccountLink,
	type AccountList,
	Badge,
	Card,
	formatDate,
	formatDateTime,
	Meter,
	plural,
	Quiet,
	type SiteStatus,
	storedShare,
	useRun,
} from "./shared";

const MB = 1024 * 1024;
const TOP = 10;

export const Storage = ({
	accounts,
	status,
}: {
	accounts: AccountList;
	status: SiteStatus | undefined;
}) => {
	const health = useQuery(api.adminPanel.serviceHealth);
	const { all, isLoaded } = accounts;
	const latest = health?.storage[health.storage.length - 1];
	const booksOf = (matches: (account: AdminAccount) => boolean) =>
		all
			.filter(matches)
			.reduce((total, account) => total + account.usedBytes, 0);
	const parts = [
		{
			key: "free",
			label: "Books of free accounts",
			value: booksOf((a) => a.plan === "free"),
		},
		{
			key: "supporters",
			label: "Books of Supporters",
			value: booksOf((a) => a.plan === "supporter"),
		},
		{
			key: "covers",
			label: latest
				? `Covers, on ${formatDate(latest.day + 12 * 60 * 60 * 1000)}`
				: "Covers",
			value: latest?.coverBytes ?? 0,
		},
	].map((part) => ({ ...part, display: formatStorage(part.value) }));

	return (
		<div className="grid items-start gap-4 md:grid-cols-2">
			<div className="space-y-4">
				{status ? (
					<Limits
						// Starts over from what was saved, here or in another window.
						key={`${status.storageLimitsOn} ${status.freeLimitBytes} ${status.supporterLimitBytes}`}
						accounts={accounts}
						status={status}
					/>
				) : (
					<Card title="Limits">
						<Quiet>Loading…</Quiet>
					</Card>
				)}
				<BarList
					title="What takes up the space"
					isLoading={!isLoaded || !health}
					rows={parts}
					empty="Nothing is stored yet."
				/>
				<CleanUp accounts={accounts} lastRun={health?.jobs} />
			</div>
			<div className="space-y-4">
				<StorageChart health={health} />
				<TopAccounts
					accounts={accounts}
					limitsOn={status?.storageLimitsOn ?? true}
				/>
			</div>
		</div>
	);
};

const Limits = ({
	accounts: { all, isLoaded },
	status,
}: {
	accounts: AccountList;
	status: SiteStatus;
}) => {
	const setStorageLimits = useMutation(api.adminPanel.setStorageLimits);
	const { run, isBusy } = useRun();
	const [isOn, setIsOn] = useState(status.storageLimitsOn);
	const [free, setFree] = useState<Size>(inUnit(status.freeLimitBytes));
	const [supporter, setSupporter] = useState<Size>(
		inUnit(status.supporterLimitBytes),
	);
	const [isConfirming, setIsConfirming] = useState(false);
	const freeMb = sizeInMb(free);
	const supporterMb = sizeInMb(supporter);
	const isValid = freeMb !== null && supporterMb !== null;
	const isChanged =
		isOn !== status.storageLimitsOn ||
		(freeMb ?? 0) * MB !== status.freeLimitBytes ||
		(supporterMb ?? 0) * MB !== status.supporterLimitBytes;
	const over =
		isOn && isValid
			? all.filter((account) => {
					const limit = account.hasOwnLimit
						? account.limitBytes
						: (account.plan === "supporter" ? supporterMb : freeMb) * MB;
					return account.usedBytes > limit;
				}).length
			: 0;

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
			aside={
				<Badge tone={status.storageLimitsOn ? "ok" : "danger"}>
					{status.storageLimitsOn ? "On" : "Off"}
				</Badge>
			}
		>
			<form
				className="space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					if (over > 0 || !isOn) {
						setIsConfirming(true);
					} else {
						save();
					}
				}}
			>
				<label className="flex items-center gap-2.5 text-sm">
					<input
						type="checkbox"
						className="accent-[var(--accent)]"
						checked={isOn}
						onChange={(event) => setIsOn(event.target.checked)}
					/>
					Stop uploads that go over the limit
				</label>
				<SizeField label="Free accounts" value={free} onChange={setFree} />
				<SizeField
					label="Supporters"
					value={supporter}
					onChange={setSupporter}
				/>
				<p className="text-xs text-[var(--muted-2)]">
					{!isValid
						? "Use whole numbers."
						: over > 0 && isLoaded
							? `${plural(over, "account")} would be over. They keep every book, but can't add more.`
							: "People over a limit keep every book, but can't add more. To give one person a different limit, open their account."}
				</p>
				<button
					type="submit"
					className="btn btn-ghost text-xs"
					disabled={isBusy || !isValid || !isChanged}
				>
					Save limits
				</button>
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
	accounts: { all, isLoaded },
	lastRun,
}: {
	accounts: AccountList;
	lastRun: { name: string; finishedAt: number; note: string }[] | undefined;
}) => {
	const cleanUpFiles = useAction(api.adminPanel.cleanUpFiles);
	const { run, isBusy } = useRun();
	const last = lastRun?.find((job) => job.name === "files");
	const stuck = all.filter((account) => account.stuckUploads > 0);
	return (
		<Card
			title="Clean up"
			aside={
				<button
					type="button"
					className="btn btn-ghost text-xs"
					disabled={isBusy}
					onClick={() =>
						void run(async () => {
							const { removed } = await cleanUpFiles({});
							return removed === 0
								? "Nothing to clean up. Storage is measured."
								: `Removed ${plural(removed, "leftover file")}.`;
						})
					}
				>
					{isBusy ? "Cleaning up…" : "Clean up now"}
				</button>
			}
		>
			<p className="text-sm text-[var(--muted)]">
				Removes files that no book has used for a day, such as an upload someone
				abandoned. It also runs every morning.
			</p>
			<p className="mt-2 text-xs text-[var(--muted-2)]">
				{last
					? `Last run ${formatDateTime(last.finishedAt)}: ${last.note.toLowerCase()}.`
					: lastRun
						? "Not run yet."
						: "Loading…"}
			</p>
			{isLoaded && stuck.length > 0 ? (
				<div className="mt-4 border-t border-[var(--outline)] pt-3">
					<h3 className="text-sm">Uploads that never finished</h3>
					<p className="mt-1 text-xs text-[var(--muted-2)]">
						They finish by themselves when that person opens Librium on the same
						device. There is no button to remove them, because that device may
						hold the only copy of the book.
					</p>
					<ul className="mt-2 divide-y divide-[var(--outline)] text-sm">
						{stuck.map((account) => (
							<li key={account.id} className="flex justify-between gap-4 py-2">
								<AccountLink account={account} />
								<span className="shrink-0 text-[var(--muted-2)]">
									{plural(account.stuckUploads, "book")}
								</span>
							</li>
						))}
					</ul>
				</div>
			) : null}
		</Card>
	);
};

const TopAccounts = ({
	accounts: { all, isLoaded },
	limitsOn,
}: {
	accounts: AccountList;
	limitsOn: boolean;
}) => {
	const top = [...all]
		.filter((account) => account.usedBytes > 0 || account.hasOwnLimit)
		.sort((a, b) => b.usedBytes - a.usedBytes)
		.slice(0, TOP);
	return (
		<Card
			title="Using the most"
			aside={
				<Link
					to="/admin"
					search={{ tab: "accounts", sort: "stored" }}
					className="text-xs text-[var(--muted-2)] hover:text-[var(--ink)] hover:underline"
				>
					See all
				</Link>
			}
		>
			{!isLoaded || top.length === 0 ? (
				<Quiet>{isLoaded ? "Nothing is stored yet." : "Loading…"}</Quiet>
			) : (
				<ul className="space-y-3 text-sm">
					{top.map((account) => (
						<li key={account.id}>
							<div className="mb-1.5 flex items-baseline justify-between gap-3">
								<AccountLink account={account} className="min-w-0" />
								<span className="shrink-0 text-xs text-[var(--muted-2)]">
									{formatStorage(account.usedBytes)}
									{limitsOn
										? ` of ${formatStorage(account.limitBytes)}${account.hasOwnLimit ? ", own limit" : ""}`
										: ""}
								</span>
							</div>
							{limitsOn ? <Meter share={storedShare(account)} /> : null}
						</li>
					))}
				</ul>
			)}
		</Card>
	);
};
