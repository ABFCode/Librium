import { type Saying, sayingAt } from "./sayings";

// Reads a book aloud. It doesn't need the page: with the screen off nothing is drawn
// or scrolled any more, and timers sleep. Only the end of a sentence still arrives, so
// everything goes on from there.

export type Chapter = {
	// Its number in the list of chapters.
	index: number;
	language: string;
	sayings: Saying[];
};
export type NarratorPlace<C extends Chapter = Chapter> = {
	chapter: C;
	saying: Saying;
	// Rises with each sentence. The same when only the words were corrected.
	count: number;
};
export type NarratorState<C extends Chapter = Chapter> = {
	status: "off" | "loading" | "speaking" | "paused";
	place: NarratorPlace<C> | null;
	problem: string | null;
};
/** When it stops by itself: at a time, or at the end of the chapter. */
export type SleepAt = number | "chapter" | null;

type Start = { index: number; blockIndex: number; offset: number };
type NarratorArgs<C extends Chapter> = {
	/** The chapter, or the next one with words. Null at the end of the book. */
	load: (index: number) => Promise<C | null>;
	/** Once for each paragraph, and again when it goes on after a pause. */
	onPlace: (place: NarratorPlace<C>) => void;
	voice: (language: string) => {
		rate: number;
		voice: SpeechSynthesisVoice | null;
		// Why there is none.
		missing?: string | null;
	};
	synth?: SpeechSynthesis;
};

const OFF = { status: "off", place: null, problem: null } as const;

const isApple = () => Boolean(navigator.vendor?.startsWith("Apple"));

export class Narrator<C extends Chapter = Chapter> {
	private state: NarratorState<C> = OFF;
	private readonly listeners = new Set<() => void>();
	private chapter: C | null = null;
	private at = 0;
	// What is being opened, until it is there.
	private wanted: Start | null = null;
	// Rises with everything that makes what was started before obsolete.
	private turn = 0;
	private failures = 0;
	private sleepAt: SleepAt = null;
	private toldBlock = "";
	private count = 0;
	private renewals = 0;
	// Chrome forgets one that nothing holds on to, and its end never comes.
	readonly held: { utterance?: SpeechSynthesisUtterance } = {};

	constructor(private readonly args: NarratorArgs<C>) {}

	listen = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};
	getState = () => this.state;
	getSleep = () => this.sleepAt;

	private set(change: Partial<NarratorState<C>>) {
		this.state = { ...this.state, ...change };
		for (const listener of this.listeners) {
			listener();
		}
	}
	private get synth(): SpeechSynthesis | undefined {
		return this.args.synth ?? window.speechSynthesis;
	}
	/** What was started before says and does nothing any more. */
	private hush() {
		this.synth?.cancel();
		return ++this.turn;
	}

	setSleep(sleepAt: SleepAt) {
		this.sleepAt = sleepAt;
		this.set({});
	}
	/** One that is over since a pause is no reason to stop again. */
	private dropOldSleep() {
		if (typeof this.sleepAt === "number" && Date.now() >= this.sleepAt) {
			this.sleepAt = null;
		}
	}

	async start(index: number, place: { blockIndex: number; offset: number }) {
		this.toldBlock = "";
		this.failures = 0;
		this.chapter = null;
		this.hush();
		if (isApple()) {
			// An iPhone only speaks if the first time was during a tap. The chapter
			// comes too late for that.
			this.synth?.speak(new SpeechSynthesisUtterance(""));
		}
		this.set({ status: "loading", place: null, problem: null });
		await this.open({ index, ...place });
	}
	private async open(wanted: Start) {
		const turn = ++this.turn;
		this.wanted = wanted;
		const chapter = await this.args.load(wanted.index).catch(() => undefined);
		if (turn !== this.turn) {
			return;
		}
		if (chapter === undefined) {
			// It is still wanted: play tries again.
			this.set({
				status: "paused",
				problem: "The text of this chapter isn't there",
			});
			return;
		}
		this.wanted = null;
		if (chapter) {
			this.chapter = chapter;
			this.at =
				chapter.index === wanted.index ? sayingAt(chapter.sayings, wanted) : 0;
			if (isApple()) {
				// The empty one of the start may never say that it is done.
				this.synth?.cancel();
			}
			this.speak();
			return;
		}
		const isEnd = this.chapter !== null;
		this.stop();
		if (!isEnd) {
			this.set({ problem: "There is nothing to read aloud here" });
		}
	}

	private speak() {
		const { chapter } = this;
		const saying = chapter?.sayings[this.at];
		if (!chapter || !saying) {
			return;
		}
		const turn = ++this.turn;
		const place = { chapter, saying, count: ++this.count };
		this.set({ status: "speaking", place, problem: null });
		const block = `${chapter.index} ${saying.block}`;
		if (block !== this.toldBlock) {
			this.toldBlock = block;
			this.args.onPlace(place);
		}

		const { rate, voice, missing } = this.args.voice(chapter.language);
		if (missing) {
			this.set({ status: "paused", problem: missing });
			return;
		}
		const utterance = new SpeechSynthesisUtterance(saying.text);
		utterance.lang = voice?.lang ?? chapter.language;
		utterance.voice = voice;
		utterance.rate = rate;
		utterance.onend = () => {
			if (turn === this.turn) {
				this.failures = 0;
				void this.goOn(1);
			}
		};
		utterance.onerror = ({ error }) => {
			if (turn !== this.turn) {
				return;
			}
			this.failures++;
			// Not by us: the browser broke it off, and would do so with the next.
			const problem =
				error === "interrupted" || error === "canceled"
					? "Reading stopped. Some browsers only read while they are on the screen."
					: error === "not-allowed"
						? "Press play to go on"
						: this.failures > 2
							? "This voice doesn't answer. Try another one."
							: null;
			if (problem) {
				this.turn++;
				this.set({ status: "paused", problem });
			} else {
				// One sentence that a voice can't say is no reason to stop.
				void this.goOn(1);
			}
		};
		this.held.utterance = utterance;
		this.synth?.speak(utterance);
	}

	/** To the next sentence or the one before, also over the end of a chapter. */
	private async goOn(by: 1 | -1) {
		if (!this.chapter) {
			return;
		}
		if (
			by === 1 &&
			typeof this.sleepAt === "number" &&
			Date.now() >= this.sleepAt
		) {
			this.sleepAt = null;
			this.at = Math.min(this.at + 1, this.chapter.sayings.length - 1);
			this.pause();
			return;
		}
		const next = this.at + by;
		if (next >= 0 && next < this.chapter.sayings.length) {
			this.at = next;
			this.speak();
			return;
		}
		if (by < 0) {
			this.at = 0;
			this.speak();
			return;
		}
		if (this.sleepAt === "chapter") {
			this.sleepAt = null;
			this.pause();
			return;
		}
		await this.open({
			index: this.chapter.index + 1,
			blockIndex: 0,
			offset: 0,
		});
	}

	step(by: 1 | -1) {
		if (this.state.status === "off" || this.wanted) {
			return;
		}
		this.dropOldSleep();
		this.hush();
		void this.goOn(by);
	}
	// Not the browser's own pause: on Android it doesn't come back from it.
	pause() {
		if (this.state.status !== "off") {
			this.hush();
			this.set({ status: "paused" });
		}
	}
	/** The sentence from its beginning, or the chapter that was being opened. */
	resume() {
		if (this.state.status !== "paused") {
			return;
		}
		this.toldBlock = "";
		this.failures = 0;
		this.dropOldSleep();
		this.hush();
		if (this.wanted) {
			this.set({ status: "loading", problem: null });
			void this.open(this.wanted);
		} else {
			this.speak();
		}
	}
	/** With another voice or speed, at once. */
	again() {
		if (this.state.status === "speaking" && !this.wanted) {
			this.hush();
			this.speak();
		}
	}
	/**
	 * The words or the chapters have changed. The sentence that is being said goes on
	 * to its end, and the next one is a new one.
	 */
	async renew(index: number) {
		const old = this.chapter;
		if (!old || this.wanted) {
			// What is still to come is new anyway.
			return;
		}
		const round = ++this.renewals;
		const chapter = await this.args.load(index).catch(() => null);
		const said = old.sayings[this.at];
		if (
			!chapter ||
			!said ||
			round !== this.renewals ||
			this.chapter !== old ||
			this.wanted
		) {
			return;
		}
		const inBlock = (one: Saying) => one.block === said.block;
		const nth = old.sayings.filter(inBlock).indexOf(said);
		const first = chapter.sayings.findIndex(inBlock);
		const count = chapter.sayings.filter(inBlock).length;
		this.at =
			first < 0
				? sayingAt(chapter.sayings, { blockIndex: said.block, offset: 0 })
				: first + Math.min(nth, count - 1);
		this.chapter = chapter;
		this.set({
			place: {
				chapter,
				saying: chapter.sayings[this.at],
				count: this.count,
			},
		});
	}
	stop() {
		// Off with a problem, it still has something to say.
		if (this.state.status === "off" && !this.state.problem) {
			return;
		}
		this.hush();
		this.chapter = null;
		this.wanted = null;
		this.held.utterance = undefined;
		this.sleepAt = null;
		this.set(OFF);
	}
}
