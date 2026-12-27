// Several devices, one server and a bad network, all in one process and in made-up
// time. Each device runs its own copy of the app's code (device.tsx) against its own
// storage. The server runs the real functions.
import { createContext, type Script } from "node:vm";
import type { convexTest } from "convex-test";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { vi } from "vitest";
import type { App, Shown, start } from "./device";

export const randomFrom = (seed: number) => {
	let state = seed | 0;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

// ── Time ─────────────────────────────────────────────────────────────────────

const realImmediate = globalThis.setImmediate;
let busy = 0;
/** Work that runs by itself, such as a database's. Time stands still for it. */
const immediate = (run: (...args: unknown[]) => void, ...args: unknown[]) => {
	busy++;
	return realImmediate(() => {
		busy--;
		run(...args);
	});
};
const turn = () => new Promise<void>((resolve) => realImmediate(resolve));

export class Broken extends Error {}
const MOST_TURNS = 30_000;

type Timer = { at: number; order: number; run: () => void };

export class Clock {
	now = Date.UTC(2027, 0, 1);
	private timers = new Map<number, Timer>();
	private count = 0;
	// Since time went on by a second.
	private turns = 0;
	private second = 0;

	constructor() {
		globalThis.setImmediate = immediate as typeof setImmediate;
		vi.useFakeTimers({ toFake: ["Date"], now: this.now });
	}
	end() {
		globalThis.setImmediate = realImmediate;
		vi.useRealTimers();
	}
	after(ms: number, run: () => void) {
		const order = ++this.count;
		this.timers.set(order, { at: this.now + Math.max(0, ms), order, run });
		return order;
	}
	cancel(order: number) {
		this.timers.delete(order);
	}
	/** Until nothing happens any more without time passing. */
	private async settle() {
		for (;;) {
			if (++this.turns > MOST_TURNS) {
				throw new Broken("a device is busy without end");
			}
			await turn();
			if (busy === 0) {
				await turn();
				if (busy === 0) {
					return;
				}
			}
		}
	}
	/** Stops in the middle of what is going on, such as a write. */
	async soon(turns: number) {
		for (let i = 0; i < turns; i++) {
			await turn();
		}
	}
	async pass(ms: number) {
		const until = this.now + ms;
		await this.settle();
		for (;;) {
			let next: Timer | undefined;
			for (const timer of this.timers.values()) {
				if (
					timer.at <= until &&
					(!next ||
						timer.at < next.at ||
						(timer.at === next.at && timer.order < next.order))
				) {
					next = timer;
				}
			}
			if (!next) {
				break;
			}
			this.timers.delete(next.order);
			this.set(Math.max(this.now, next.at));
			next.run();
			await this.settle();
		}
		this.set(until);
	}
	private set(now: number) {
		this.now = now;
		if (now >= this.second + 1000) {
			this.second = now;
			this.turns = 0;
		}
		vi.setSystemTime(now);
	}
}

// ── The server ───────────────────────────────────────────────────────────────

type Outcome = { value?: unknown; error?: Error };
type Call = (
	user: string,
	kind: "query" | "mutation",
	name: string,
	args: object,
) => Promise<unknown>;

export class Server {
	readonly lines = new Set<Line>();
	readonly done = new Map<string, Outcome>();
	private last: Promise<unknown> = Promise.resolve();

	constructor(
		readonly clock: Clock,
		readonly call: Call,
		readonly random: () => number,
		// How often it answers a change with an error.
		readonly failing: number,
	) {}

	/** One after the other, as if each took no time. */
	alone<T>(work: () => Promise<T>): Promise<T> {
		busy++;
		const result = this.last.then(work).finally(() => {
			busy--;
		});
		this.last = result.catch(() => {});
		return result;
	}

	/** Runs a change once, however often it arrives, and tells every device. */
	receive(from: Line | null, user: string, request: Request) {
		void this.alone(async () => {
			const { id, name, args } = request;
			if (!this.done.has(id)) {
				let outcome: Outcome;
				if (this.random() < this.failing) {
					outcome = { error: new Error("Server Error") };
				} else {
					try {
						outcome = { value: await this.call(user, "mutation", name, args) };
					} catch (error) {
						outcome = { error: error as Error };
					}
				}
				this.done.set(id, outcome);
			}
			for (const line of this.lines) {
				if (line !== from) {
					await line.tell();
				}
			}
			await from?.tell(id);
		});
	}
}

type Request = { id: string; name: string; args: object };
type Pending = Request & {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
};
let lineCount = 0;

/** The Convex client of one page: its queries, its changes, one connection. */
export class Line {
	isSignedIn = false;
	private isUp = false;
	private isClosed = false;
	private epoch = 0;
	private count = 0;
	private readonly name = `line${++lineCount}`;
	private readonly listeners = new Set<() => void>();
	private readonly watches = new Map<string, number>();
	private readonly answers = new Map<string, unknown>();
	private pending: Pending[] = [];
	private sentUntil = 0;
	private heardUntil = 0;

	constructor(
		private readonly server: Server,
		readonly user: string,
		private readonly delay: () => number,
	) {}

	listen = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};
	watch = (name: string, args: string) => {
		const key = `${name} ${args}`;
		const count = this.watches.get(key) ?? 0;
		this.watches.set(key, count + 1);
		if (count === 0) {
			this.reach((isThere) => {
				if (isThere) {
					void this.server.alone(() => this.tell());
				}
			});
		}
		return () => {
			const left = (this.watches.get(key) ?? 1) - 1;
			if (left > 0) {
				this.watches.set(key, left);
			} else {
				this.watches.delete(key);
				this.answers.delete(key);
			}
		};
	};
	answer = (name: string, args: string) => this.answers.get(`${name} ${args}`);
	send = (name: string, args: object) =>
		new Promise((resolve, reject) => {
			if (this.isClosed) {
				return;
			}
			const request = {
				id: `${this.name}:${++this.count}`,
				name,
				args: structuredClone(args),
				resolve,
				reject,
			};
			this.pending.push(request);
			this.transmit(request);
		});

	private transmit(request: Request) {
		this.reach((isThere) => {
			// On its way when the connection broke: it may have arrived.
			if (isThere || this.server.random() < 0.5) {
				this.server.receive(isThere ? this : null, this.user, request);
			}
		});
	}
	/** Something goes to the server, behind everything that went before. */
	private reach(arrive: (isThere: boolean) => void) {
		if (!this.isUp) {
			return;
		}
		const { epoch, server } = this;
		const { clock } = server;
		this.sentUntil = Math.max(this.sentUntil, clock.now + this.delay());
		clock.after(this.sentUntil - clock.now, () =>
			arrive(this.isUp && epoch === this.epoch),
		);
	}
	/** All queries at one moment, and with them what became of a change. */
	async tell(id?: string) {
		if (!this.isUp) {
			return;
		}
		const { epoch, server } = this;
		const { clock } = server;
		const answers = new Map<string, unknown>();
		for (const key of this.watches.keys()) {
			const at = key.indexOf(" ");
			const args = JSON.parse(key.slice(at + 1));
			answers.set(
				key,
				await server.call(this.user, "query", key.slice(0, at), args),
			);
		}
		this.heardUntil = Math.max(this.heardUntil, clock.now + this.delay());
		clock.after(this.heardUntil - clock.now, () => {
			if (!this.isUp || epoch !== this.epoch) {
				return;
			}
			this.isSignedIn = true;
			for (const [key, value] of answers) {
				const before = this.answers.get(key);
				if (
					this.watches.has(key) &&
					JSON.stringify(before) !== JSON.stringify(value)
				) {
					this.answers.set(key, structuredClone(value));
				}
			}
			for (const listener of [...this.listeners]) {
				listener();
			}
			const request = this.pending.find((one) => one.id === id);
			const outcome = id === undefined ? undefined : server.done.get(id);
			if (request && outcome) {
				this.pending = this.pending.filter((one) => one !== request);
				if (outcome.error) {
					request.reject(outcome.error);
				} else {
					request.resolve(structuredClone(outcome.value));
				}
			}
		});
	}
	up() {
		if (this.isUp || this.isClosed) {
			return;
		}
		this.isUp = true;
		this.epoch++;
		this.server.lines.add(this);
		this.reach((isThere) => {
			if (isThere) {
				void this.server.alone(() => this.tell());
			}
		});
		// The real client sends again what it has no answer for.
		for (const request of this.pending) {
			this.transmit(request);
		}
	}
	down() {
		this.isUp = false;
		this.server.lines.delete(this);
	}
	close() {
		this.down();
		this.isClosed = true;
		this.pending = [];
		this.listeners.clear();
	}
}

// ── A device ─────────────────────────────────────────────────────────────────

const makeStorage = () => {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, `${value}`),
		removeItem: (key: string) => void values.delete(key),
	};
};

export type Page = {
	line: Line;
	app: App;
	shown: Shown;
	isClosed: boolean;
	isVisible: boolean;
	window: EventTarget;
	document: EventTarget;
};

export class Device {
	pages: Page[] = [];
	isOnline = true;
	// Online as far as the browser knows, but nothing gets through.
	isSilent = false;
	private readonly storage = makeStorage();
	private readonly factory = new IDBFactory();
	private readonly channels = new Set<{
		name: string;
		owner: object;
		onmessage: ((event: { data: unknown }) => void) | null;
	}>();

	constructor(
		readonly name: string,
		readonly server: Server,
		// Its clock is wrong by this.
		readonly skew: number,
		readonly code: Script,
		public user: string,
		private readonly delay: () => number,
	) {}

	open(page: string | null, onShow: (shown: Shown, page: Page) => void) {
		const { server, skew, factory, channels } = this;
		const { clock } = server;
		const line = new Line(server, this.user, this.delay);
		const state = { isClosed: false, isVisible: true };
		const isOnline = () => this.isOnline;
		const RealDate = Date;
		class DeviceDate extends RealDate {
			constructor(...args: unknown[]) {
				super(...((args.length === 0 ? [clock.now + skew] : args) as [number]));
			}
			static now() {
				return clock.now + skew;
			}
		}
		const timers = new Set<number>();
		const setTimer = (run: () => void, ms = 0) => {
			const timer = clock.after(ms, () => {
				timers.delete(timer);
				if (!state.isClosed) {
					run();
				}
			});
			timers.add(timer);
			return timer;
		};
		const clearTimer = (timer?: number) => {
			if (timer) {
				timers.delete(timer);
				clock.cancel(timer);
			}
		};
		class Channel {
			onmessage: ((event: { data: unknown }) => void) | null = null;
			owner = state;
			constructor(readonly name: string) {
				channels.add(this);
			}
			postMessage(data: unknown) {
				for (const other of channels) {
					if (other !== this && other.name === this.name) {
						immediate(() => other.onmessage?.({ data }));
					}
				}
			}
			addEventListener(_: string, run: (event: { data: unknown }) => void) {
				this.onmessage = run;
			}
			close() {
				channels.delete(this);
			}
			unref() {}
		}
		const document = Object.assign(new EventTarget(), {
			nodeType: 9,
			activeElement: null,
			body: { dataset: {} },
			fonts: { load: async () => [] },
			get visibilityState() {
				return state.isVisible ? "visible" : "hidden";
			},
		});
		const container = Object.assign(new EventTarget(), {
			nodeType: 1,
			tagName: "DIV",
			namespaceURI: "http://www.w3.org/1999/xhtml",
			ownerDocument: document,
			textContent: "",
			firstChild: null,
		});
		const events = new EventTarget();
		const on = <K extends keyof EventTarget>(name: K) =>
			EventTarget.prototype[name].bind(events);
		// Its own Promise and all, as Dexie changes them.
		const global = createContext({
			addEventListener: on("addEventListener"),
			removeEventListener: on("removeEventListener"),
			dispatchEvent: on("dispatchEvent"),
			document,
			localStorage: this.storage,
			navigator: {
				get onLine() {
					return isOnline();
				},
				maxTouchPoints: 0,
				userAgent: "simulated",
			},
			indexedDB: factory,
			IDBKeyRange,
			setTimeout: setTimer,
			clearTimeout: clearTimer,
			setInterval: () => 0,
			clearInterval: () => {},
			setImmediate: immediate,
			Date: DeviceDate,
			performance: { now: () => clock.now },
			BroadcastChannel: Channel,
			crypto: globalThis.crypto,
			location: { href: "https://librium.test/" },
			innerWidth: 1000,
			innerHeight: 800,
			HTMLIFrameElement: class {},
			fetch: () => new Promise(() => {}),
			simLine: line,
			AbortController,
			Blob,
			CustomEvent,
			DOMException,
			Event,
			TextDecoder,
			TextEncoder,
			URL,
			console,
			queueMicrotask,
			structuredClone,
		});
		const module = this.code.runInContext(global) as { start: typeof start };
		const opened: Page = Object.assign(state, {
			line,
			shown: {},
			window: events,
			document,
			app: undefined as unknown as App,
		});
		opened.app = module.start(
			container as unknown as Element,
			{ user: this.user, page },
			(shown) => {
				if (!state.isClosed) {
					opened.shown = shown;
					onShow(shown, opened);
				}
			},
		);
		this.pages.push(opened);
		this.connect();
		return opened;
	}

	/** Nothing of it runs on, and what was being sent is lost or not. */
	close(page: Page) {
		page.isClosed = true;
		page.line.close();
		for (const channel of this.channels) {
			if (channel.owner === page) {
				this.channels.delete(channel);
			}
		}
		this.pages = this.pages.filter((other) => other !== page);
	}
	connect() {
		for (const { line } of this.pages) {
			if (this.isOnline && !this.isSilent) {
				line.up();
			} else {
				line.down();
			}
		}
	}
	setOnline(isOnline: boolean) {
		if (this.isOnline === isOnline) {
			return;
		}
		this.isOnline = isOnline;
		this.connect();
		for (const page of this.pages) {
			page.window.dispatchEvent(new Event(isOnline ? "online" : "offline"));
		}
	}
	setSilent(isSilent: boolean) {
		this.isSilent = isSilent;
		this.connect();
	}
	setVisible(page: Page, isVisible: boolean) {
		page.isVisible = isVisible;
		page.document.dispatchEvent(new Event("visibilitychange"));
	}
}

export type Backend = ReturnType<typeof convexTest>;
