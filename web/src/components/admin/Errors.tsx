import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { addCounts, timeAt } from "../../../convex/speed";
import { Waiting } from "../Waiting";
import { ColumnChart } from "./charts";
import { makeColumns, RANGES, type RangeKey } from "./periods";
import {
	AccountLink,
	Ago,
	Badge,
	Card,
	Chips,
	DAY_MS,
	formatDateTime,
	plural,
	Quiet,
	useRun,
} from "./shared";

type Problem = (typeof api.adminPanel.listProblems)["_returnType"][number];
type Report = (typeof api.adminPanel.listReports)["_returnType"][number];

const KINDS: Record<Problem["kind"], string> = {
	crash: "Error",
	connection: "Connection",
	sync: "Sync",
	book: "Book",
	slow: "Slow",
};

const TIMINGS = [
	{ key: "start", label: "Starting" },
	{ key: "connect", label: "Connecting" },
	{ key: "openBook", label: "Opening a book" },
	{ key: "chapter", label: "Changing chapter" },
] as const;

/** What goes wrong on people's devices, and how fast the app is there. */
export const Errors = () => (
	<div className="space-y-4">
		<Problems />
		<Speed />
	</div>
);

// ── Problems ─────────────────────────────────────────────────────────────

const Problems = () => {
	const problems = useQuery(api.adminPanel.listProblems);
	const [show, setShow] = useState<"open" | "fixed">("open");
	const isFixed = (problem: Problem) => problem.fixedAt !== undefined;
	const open = problems?.filter((problem) => !isFixed(problem));
	const fixed = problems?.filter(isFixed);
	const shown = show === "open" ? open : fixed;
	return (
		<Card
			title="Problems"
			aside={
				fixed?.length ? (
					<Chips
						label="Which problems"
						options={[
							{ key: "open", label: "Open", count: open?.length },
							{ key: "fixed", label: "Fixed", count: fixed.length },
						]}
						value={show}
						onChange={setShow}
					/>
				) : null
			}
		>
			{!shown ? (
				<Waiting label="Loading" />
			) : shown.length === 0 ? (
				<Quiet>
					{show === "open"
						? "No problems on anyone's device in the last month."
						: "Nothing marked as fixed."}
				</Quiet>
			) : (
				<ul className="-my-2 divide-y divide-[var(--outline)]">
					{shown.map((problem) => (
						<ProblemRow key={problem.id} problem={problem} />
					))}
				</ul>
			)}
		</Card>
	);
};

const ProblemRow = ({ problem }: { problem: Problem }) => {
	const setFixed = useMutation(api.adminPanel.setProblemFixed);
	const { run, isBusy } = useRun();
	const [isOpen, setIsOpen] = useState(false);
	const isFixed = problem.fixedAt !== undefined;
	return (
		<li className="py-3 text-sm">
			<div className="flex items-start justify-between gap-4">
				<button
					type="button"
					className="group min-w-0 flex-1 text-left"
					aria-expanded={isOpen}
					onClick={() => setIsOpen(!isOpen)}
				>
					<span className="block font-medium [overflow-wrap:anywhere] group-hover:underline">
						{problem.title}
					</span>
					<span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted-2)]">
						<Badge tone="plain">{KINDS[problem.kind]}</Badge>
						<span>{plural(problem.count, "time")}</span>
						<span>{plural(problem.devices, "device")}</span>
						<span>{problem.browsers.join(", ")}</span>
						<Ago time={problem.lastAt} />
					</span>
				</button>
				<button
					type="button"
					className="btn btn-ghost shrink-0 text-xs"
					disabled={isBusy}
					onClick={() =>
						void run(async () => {
							await setFixed({ problemId: problem.id, isFixed: !isFixed });
							return isFixed
								? "Open again."
								: "Marked as fixed. It comes back if it happens again.";
						})
					}
				>
					{isFixed ? "Open again" : "Mark as fixed"}
				</button>
			</div>
			{isOpen ? <Reports problemId={problem.id} /> : null}
		</li>
	);
};

const Reports = ({ problemId }: { problemId: Problem["id"] }) => {
	const reports = useQuery(api.adminPanel.listReports, { problemId });
	const [index, setIndex] = useState(0);
	if (!reports) {
		return <Waiting label="Loading" className="mt-3" />;
	}
	const report = reports[Math.min(index, reports.length - 1)];
	if (!report) {
		return (
			<div className="mt-3">
				<Quiet>The reports themselves are gone after a month.</Quiet>
			</div>
		);
	}
	return (
		<div className="mt-3 rounded-lg bg-[var(--surface-2)] p-4">
			<div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--muted-2)]">
				<span>
					{index === 0 ? "The latest" : `${index + 1} of ${reports.length}`}
				</span>
				{reports.length > 1 ? (
					<span className="flex gap-2">
						<button
							type="button"
							className="btn btn-ghost text-xs"
							disabled={index === 0}
							onClick={() => setIndex(index - 1)}
						>
							Newer
						</button>
						<button
							type="button"
							className="btn btn-ghost text-xs"
							disabled={index >= reports.length - 1}
							onClick={() => setIndex(index + 1)}
						>
							Older
						</button>
					</span>
				) : null}
			</div>
			<ReportFacts report={report} />
		</div>
	);
};

const beforeText = (ms: number): string => {
	const seconds = Math.round(ms / 1000);
	return seconds < 100
		? `${seconds} s before`
		: seconds < 6000
			? `${Math.round(seconds / 60)} min before`
			: `${Math.round(seconds / 3600)} h before`;
};

const ReportFacts = ({ report }: { report: Report }) => (
	<>
		<dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
			{[
				["When", formatDateTime(report.happenedAt)],
				[
					"Who",
					report.externalId && report.email ? (
						<AccountLink
							key="who"
							account={{ id: report.externalId, email: report.email }}
						/>
					) : (
						"Not signed in"
					),
				],
				["Device", `${report.browser} (${report.deviceKind})`],
				["Page", report.page],
				["Version", report.version],
			].map(([name, value]) => (
				<div key={String(name)} className="contents">
					<dt className="text-[var(--muted-2)]">{name}</dt>
					<dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
				</div>
			))}
		</dl>
		{report.detail ? (
			<pre className="mt-4 max-h-64 overflow-auto whitespace-pre-wrap text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
				{report.detail}
			</pre>
		) : null}
		{report.steps.length ? (
			<>
				<h3 className="mt-4 mb-1 font-[family-name:var(--font-body)] text-xs font-medium text-[var(--muted-2)]">
					What came before
				</h3>
				<ol className="text-xs">
					{report.steps.map((step, i) => (
						<li
							// biome-ignore lint/suspicious/noArrayIndexKey: never reordered
							key={i}
							className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-0.5"
						>
							<span className="tabular-nums text-[var(--muted-2)]">
								{beforeText(step.before)}
							</span>
							<span className="[overflow-wrap:anywhere]">{step.what}</span>
						</li>
					))}
				</ol>
			</>
		) : null}
	</>
);

// ── Speed ────────────────────────────────────────────────────────────────

const secondsText = (ms: number | null): string =>
	ms === null
		? "–"
		: ms < 950
			? `${(ms / 1000).toFixed(2)} s`
			: `${(ms / 1000).toFixed(1)} s`;

const Speed = () => {
	const rows = useQuery(api.adminPanel.deviceSpeed);
	const [timing, setTiming] =
		useState<(typeof TIMINGS)[number]["key"]>("openBook");
	const [rangeKey, setRangeKey] = useState<RangeKey>("30");
	const range = RANGES.find((r) => r.key === rangeKey) ?? RANGES[1];
	const now = Date.now();
	const since =
		Math.floor(now / DAY_MS) * DAY_MS + DAY_MS - range.days * DAY_MS;
	const chosen = (rows ?? []).filter(
		(row) => row.name === timing && row.day >= since,
	);
	const sum = (some: typeof chosen) =>
		some.reduce<number[]>((all, row) => addCounts(all, row.ranges), []);
	const countOf = (ranges: number[]) => ranges.reduce((a, b) => a + b, 0);
	const all = sum(chosen);
	const browsers = [...new Set(chosen.map((row) => row.browser))]
		.map((browser) => {
			const ranges = sum(chosen.filter((row) => row.browser === browser));
			return { browser, ranges, count: countOf(ranges) };
		})
		.sort((a, b) => b.count - a.count);
	return (
		<>
			<div className="flex flex-wrap items-center justify-between gap-3 pt-4">
				<Chips
					label="What was timed"
					isOneRow
					options={TIMINGS}
					value={timing}
					onChange={setTiming}
				/>
				<Chips
					label="Period"
					options={RANGES}
					value={rangeKey}
					onChange={setRangeKey}
				/>
			</div>
			<div className="grid items-start gap-4 md:grid-cols-2">
				<ColumnChart
					title="Typical time"
					headline={secondsText(timeAt(all, 0.5))}
					detail="half were faster"
					isLoading={!rows}
					columns={makeColumns(now, range.days, range.bucketDays, (from, to) =>
						timeAt(
							sum(chosen.filter((row) => row.day >= from && row.day < to)),
							0.5,
						),
					)}
					formatValue={secondsText}
					formatTick={(ms) => `${ms / 1000} s`}
				/>
				<Card title="By browser">
					{!rows ? (
						<Waiting label="Loading" />
					) : browsers.length === 0 ? (
						<Quiet>Nothing timed yet.</Quiet>
					) : (
						<table className="w-full text-sm">
							<thead>
								<tr className="text-xs text-[var(--muted-2)]">
									<th className="pb-2 text-left font-normal">Browser</th>
									<th className="pb-2 text-right font-normal">Typical</th>
									<th className="pb-2 text-right font-normal">Slowest 5%</th>
									<th className="pb-2 text-right font-normal">Times</th>
								</tr>
							</thead>
							<tbody>
								{browsers.map(({ browser, ranges, count }) => (
									<tr
										key={browser}
										className="border-t border-[var(--outline)]"
									>
										<th scope="row" className="py-2 text-left font-normal">
											{browser}
										</th>
										<td className="py-2 text-right tabular-nums">
											{secondsText(timeAt(ranges, 0.5))}
										</td>
										<td className="py-2 text-right tabular-nums">
											{secondsText(timeAt(ranges, 0.95))}
										</td>
										<td className="py-2 text-right tabular-nums">
											{count.toLocaleString()}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
				</Card>
			</div>
		</>
	);
};
