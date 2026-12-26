import type {
	DeviceReport,
	ProblemKind,
	TimingName,
} from "../../convex/deviceLog";
import { activeLocalUserId } from "./db";
import { getSyncDeviceInfo } from "./syncDevice";

// Faults and slow moments on this device, for the Errors tab of the admin page.
// Sent over plain requests, never over Convex's live connection: that being
// down is the first thing worth knowing. Until it is sent a report waits here,
// also through a reload. It holds no titles, text or addresses: see withoutNames.

type Problem = DeviceReport["problems"][number];
type Queued = Omit<Problem, "ago" | "steps"> & {
	at: number;
	steps: { at: number; what: string }[];
	user: string | null;
};
type Timing = DeviceReport["timings"][number] & { id: string };
type Queue = { problems: Queued[]; timings: Timing[] };

const QUEUE_KEY = "librium:deviceLog";
const MAX_STEPS = 20;
const MAX_QUEUED = 20;
const MAX_TIMINGS = 60;
// A browser only lets 64 KB out of a page that is closing.
const PROBLEMS_PER_REQUEST = 5;
// The same thing over and over is one thing.
const REPEAT_MS = 10 * 60 * 1000;
const RETRY_MS = 60_000;
const GIVE_UP_MS = 15_000;

const SLOW: Record<TimingName, { limit: number; title: string }> = {
	start: { limit: 10_000, title: "Starting took very long" },
	// ConnectionWatch reports it while it lasts.
	connect: { limit: Number.POSITIVE_INFINITY, title: "" },
	openBook: { limit: 10_000, title: "Opening a book took very long" },
	chapter: { limit: 3_000, title: "Changing chapter took very long" },
};

let endpoint: string | null = null;
let cookieOf: () => string = () => "";
let steps: { at: number; what: string }[] = [];
let navigatedAt = 0;
let hiddenAt = -1;
let isSending = false;
let timer: number | undefined;
const reportedAt = new Map<string, number>();

const isName = /^[\w$.-]{1,40}$/;

/**
 * Takes out what could tell what someone reads or who they are: quoted text,
 * file names, addresses, ids and tokens. A name from the code, as in "reading
 * 'length'", may stay, except where books are read: there it could be a title.
 */
export const withoutNames = (text: string, isAboutBook = false): string =>
	text
		.replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/g, "$1")
		.replace(/[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi, "<email>")
		.replace(
			/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|`[^`\n]*`|(?<!\w)'[^'\n]*'(?!\w)/g,
			(quoted) =>
				!isAboutBook && isName.test(quoted.slice(1, -1)) ? quoted : "“…”",
		)
		.replace(
			/[^\s/\\]+\.(?:x?html?|epub|opf|ncx|txt|md|jpe?g|png|gif|svg|webp)\b/gi,
			"<file>",
		)
		.replace(/(?=[\w-]*\d)[\w-]{24,}(?:\.[\w-]+)*/g, "<id>");

const read = (): Queue => {
	try {
		const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "null");
		return {
			problems: Array.isArray(saved?.problems) ? saved.problems : [],
			timings: Array.isArray(saved?.timings) ? saved.timings : [],
		};
	} catch {
		return { problems: [], timings: [] };
	}
};
const write = (queue: Queue) => {
	try {
		localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
	} catch {
		// No room, or no storage in this tab. Then it is lost.
	}
};

const sendIn = (ms: number) => {
	window.clearTimeout(timer);
	timer = window.setTimeout(() => void send(), ms);
};

const send = async (): Promise<void> => {
	if (!endpoint || isSending) {
		return;
	}
	const queue = read();
	const user = queue.problems[0]?.user ?? null;
	// One person's reports at a time, should two share this device.
	const problems = queue.problems
		.filter((problem) => problem.user === user)
		.slice(0, PROBLEMS_PER_REQUEST);
	const { timings } = queue;
	if (problems.length === 0 && timings.length === 0) {
		return;
	}
	const now = Date.now();
	const device = getSyncDeviceInfo();
	const report: DeviceReport = {
		deviceId: device.id,
		deviceKind: device.kind,
		version: import.meta.env.VITE_APP_VERSION ?? "dev",
		user,
		// How long ago, because this device's clock can be wrong.
		problems: problems.map(({ at, user: _, steps, ...problem }) => ({
			...problem,
			ago: Math.max(0, now - at),
			steps: steps.map((step) => ({
				before: Math.max(0, at - step.at),
				what: step.what,
			})),
		})),
		timings: timings.map(({ name, ms }) => ({ name, ms })),
	};
	isSending = true;
	try {
		const cookie = cookieOf();
		const response = await fetch(endpoint, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				// Says whose report it is. The server keeps the account, not this.
				...(cookie ? { "better-auth-cookie": cookie } : {}),
			},
			body: JSON.stringify(report),
			keepalive: true,
			signal: AbortSignal.timeout(GIVE_UP_MS),
		});
		if (response.status === 403) {
			// Reports aren't wanted from this account.
			endpoint = null;
			localStorage.removeItem(QUEUE_KEY);
			return;
		}
		if (response.status >= 500 || response.status === 429) {
			sendIn(RETRY_MS);
			return;
		}
		// Something can have been added meanwhile.
		const sent = new Set([...problems, ...timings].map((entry) => entry.id));
		const left = read();
		const rest: Queue = {
			problems: left.problems.filter((problem) => !sent.has(problem.id)),
			timings: left.timings.filter((timing) => !sent.has(timing.id)),
		};
		write(rest);
		if (rest.problems.length > 0) {
			sendIn(1000);
		}
	} catch {
		sendIn(RETRY_MS);
	} finally {
		isSending = false;
	}
};

const pageName = () => {
	const [first] = location.pathname.split("/").filter(Boolean);
	return first ? `/${first}` : "/";
};

/** Something that happened, in case a problem follows. Never a title. */
export const noteStep = (what: string): void => {
	if (endpoint) {
		steps = [...steps, { at: Date.now(), what }].slice(-MAX_STEPS);
	}
};

const describe = (cause: unknown): string =>
	cause instanceof Error
		? // Firefox and Safari leave the message out of the stack.
			cause.stack?.includes(cause.message)
			? cause.stack
			: `${cause.name}: ${cause.message}\n${cause.stack ?? ""}`
		: String(cause ?? "");

export const reportProblem = (
	kind: ProblemKind,
	title: string,
	cause?: unknown,
): void => {
	if (!endpoint) {
		return;
	}
	const isAboutBook = kind === "book";
	const clean = withoutNames(title, isAboutBook).slice(0, 200);
	const last = reportedAt.get(clean);
	if (last !== undefined && Date.now() - last < REPEAT_MS) {
		return;
	}
	reportedAt.set(clean, Date.now());
	const queue = read();
	const problem: Queued = {
		id: crypto.randomUUID(),
		kind,
		title: clean,
		detail: withoutNames(describe(cause), isAboutBook).slice(0, 2000),
		page: pageName(),
		at: Date.now(),
		steps,
		user: activeLocalUserId(),
	};
	write({
		...queue,
		problems: [...queue.problems, problem].slice(-MAX_QUEUED),
	});
	noteStep(`Problem: ${clean}`);
	sendIn(2000);
};

/**
 * How long something took. Time in the background doesn't count: a browser
 * slows a hidden page down or stops it.
 */
export const measure = (name: TimingName, from: number): void => {
	if (!endpoint || document.visibilityState === "hidden" || hiddenAt >= from) {
		return;
	}
	const ms = Math.round(performance.now() - from);
	const queue = read();
	write({
		...queue,
		timings: [...queue.timings, { id: crypto.randomUUID(), name, ms }].slice(
			-MAX_TIMINGS,
		),
	});
	if (ms > SLOW[name].limit) {
		reportProblem("slow", SLOW[name].title, `${(ms / 1000).toFixed(1)} s`);
	}
};

/** From the click that led to this page. */
export const measureSinceClick = (name: TimingName): void =>
	measure(name, navigatedAt);

// Noise: from add-ons, harmless, or on purpose.
const isNoise = (cause: unknown, message: string) =>
	message.startsWith("Script error") ||
	message.includes("ResizeObserver loop") ||
	(cause instanceof Error &&
		(cause.name === "AbortError" || /-extension:\/\//.test(cause.stack ?? "")));

export const reportCrash = (cause: unknown, message = ""): void => {
	const text =
		cause instanceof Error
			? `${cause.name}: ${cause.message}`
			: message || String(cause);
	if (!isNoise(cause, text)) {
		// The number of a request to Convex would make each one a new problem.
		reportProblem(
			"crash",
			text.replace(/\[Request ID: \w+\]\s*/, "").split("\n")[0],
			cause,
		);
	}
};

type Router = {
	subscribe: (
		event: "onBeforeNavigate",
		listener: (event: {
			fromLocation?: unknown;
			toLocation: { pathname: string };
			pathChanged: boolean;
		}) => void,
	) => unknown;
};

export const startDeviceLog = (router: Router, getCookie: () => string) => {
	const site = import.meta.env.VITE_CONVEX_SITE_URL;
	if (!site) {
		return;
	}
	endpoint = `${site}/device-log`;
	cookieOf = getCookie;
	noteStep(`Started on ${pageName()}`);
	window.addEventListener("error", (event) =>
		reportCrash(event.error, event.message),
	);
	window.addEventListener("unhandledrejection", (event) =>
		reportCrash(event.reason),
	);
	window.addEventListener("online", () => {
		noteStep("Online");
		sendIn(2000);
	});
	window.addEventListener("offline", () => noteStep("Offline"));
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") {
			hiddenAt = performance.now();
			noteStep("Put away");
			// It may never come back.
			void send();
		} else {
			noteStep("Taken out again");
		}
	});
	router.subscribe(
		"onBeforeNavigate",
		({ fromLocation, toLocation, pathChanged }) => {
			if (fromLocation && pathChanged) {
				navigatedAt = performance.now();
				noteStep(
					`Went to /${toLocation.pathname.split("/").filter(Boolean)[0] ?? ""}`,
				);
			}
		},
	);
	sendIn(8000);
};
