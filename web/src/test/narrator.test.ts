import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Narrator } from "../lib/narrator";

// A voice that says nothing and is done when the test says so.
class Utterance {
	onend: (() => void) | null = null;
	onerror: ((event: { error: string }) => void) | null = null;
	lang = "";
	rate = 1;
	voice = null;
	constructor(readonly text: string) {}
}
const setUp = (chapters: Record<number, string[]>) => {
	const spoken: Utterance[] = [];
	const said: string[] = [];
	const places: string[] = [];
	const cancel = vi.fn();
	const missing: { why: string | null } = { why: null };
	const load = vi.fn(async (index: number) => {
		const numbers = Object.keys(chapters).map(Number);
		const found = numbers.find((number) => number >= index);
		return found === undefined
			? null
			: {
					index: found,
					language: "en",
					sayings: chapters[found].map((text, block) => ({
						block,
						from: 0,
						to: text.length,
						text,
					})),
				};
	});
	const narrator = new Narrator({
		load,
		onPlace: ({ chapter, saying }) =>
			places.push(`${chapter.index}:${saying.block}`),
		voice: () => ({
			rate: 1.5,
			voice: null,
			missing: missing.why,
		}),
		synth: {
			cancel,
			speak: (utterance: Utterance) => {
				spoken.push(utterance);
				said.push(utterance.text);
			},
		} as never,
	});
	const settle = () => new Promise((resolve) => setTimeout(resolve));
	return {
		narrator,
		missing,
		spoken,
		said,
		places,
		load,
		status: () => narrator.getState().status,
		/** The voice comes to the end of what it says. */
		end: async () => {
			spoken.at(-1)?.onend?.();
			await settle();
		},
		fail: async (error = "synthesis-failed") => {
			spoken.at(-1)?.onerror?.({ error });
			await settle();
		},
	};
};
const start = { blockIndex: 0, offset: 0 };

beforeEach(() => vi.stubGlobal("SpeechSynthesisUtterance", Utterance));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("the narrator", () => {
	it("goes from sentence to sentence and chapter to chapter, to the end", async () => {
		const { narrator, said, places, end, status } = setUp({
			0: ["a", "b"],
			// One in between has no words.
			2: ["c"],
		});
		await narrator.start(0, { blockIndex: 1, offset: 0 });
		await end();
		expect(said).toEqual(["b", "c"]);
		expect(places).toEqual(["0:1", "2:0"]);
		expect(status()).toBe("speaking");
		await end();
		expect(status()).toBe("off");
	});

	it("says a sentence again after a pause, and hears no old end", async () => {
		const { narrator, spoken, said, status, end } = setUp({ 0: ["a", "b"] });
		await narrator.start(0, start);
		narrator.pause();
		// Browsers say that a sentence has ended when it is broken off.
		spoken[0].onend?.();
		expect(status()).toBe("paused");
		expect(said).toEqual(["a"]);
		narrator.resume();
		expect(said).toEqual(["a", "a"]);
		await end();
		expect(said).toEqual(["a", "a", "b"]);
	});

	it("steps back and forth, not beyond the beginning", async () => {
		const { narrator, said } = setUp({ 0: ["a", "b"] });
		await narrator.start(0, start);
		narrator.step(1);
		narrator.step(-1);
		narrator.step(-1);
		expect(said).toEqual(["a", "b", "a", "a"]);
	});

	it("stops at the end of the chapter or at a time, and can go on", async () => {
		const { narrator, said, end, status } = setUp({ 0: ["a"], 1: ["b", "c"] });
		await narrator.start(0, start);
		narrator.setSleep("chapter");
		await end();
		expect(status()).toBe("paused");
		expect(narrator.getSleep()).toBeNull();
		narrator.resume();
		await end();
		expect(said).toEqual(["a", "a", "b"]);
		narrator.setSleep(Date.now() - 1);
		await end();
		expect(status()).toBe("paused");
		narrator.resume();
		expect(said.at(-1)).toBe("c");
	});

	it("leaves out what a voice can't say, and gives up when it says nothing", async () => {
		const { narrator, said, fail, status } = setUp({
			0: ["a", "b", "c", "d", "e"],
		});
		await narrator.start(0, start);
		await fail();
		await fail();
		expect(said).toEqual(["a", "b", "c"]);
		await fail();
		expect(status()).toBe("paused");
		expect(narrator.getState().problem).toMatch(/voice/);
		narrator.resume();
		expect(said.at(-1)).toBe("c");
	});

	it("stays at a sentence that the browser broke off", async () => {
		const { narrator, said, fail, status } = setUp({ 0: ["a", "b"] });
		await narrator.start(0, start);
		await fail("interrupted");
		expect(status()).toBe("paused");
		expect(narrator.getState().problem).toMatch(/on the screen/);
		narrator.resume();
		expect(said).toEqual(["a", "a"]);
		expect(narrator.getState().problem).toBeNull();
	});

	it("says when there is nothing to read, or nothing arrives", async () => {
		const { narrator, load, end } = setUp({ 0: ["a"] });
		await narrator.start(5, start);
		expect(narrator.getState()).toMatchObject({
			status: "off",
			problem: expect.stringContaining("nothing to read"),
		});
		await narrator.start(0, start);
		load.mockRejectedValueOnce(new Error("no database"));
		await end();
		expect(narrator.getState()).toMatchObject({
			status: "paused",
			problem: expect.stringContaining("text of this chapter"),
		});
	});

	it("doesn't speak without a voice that was allowed", async () => {
		const { narrator, said, status, missing } = setUp({ 0: ["a"] });
		missing.why = "Pick a voice first";
		await narrator.start(0, start);
		expect(said).toEqual([]);
		expect(status()).toBe("paused");
		expect(narrator.getState().problem).toBe("Pick a voice first");
		missing.why = null;
		narrator.resume();
		expect(said).toEqual(["a"]);
	});

	it("can be paused while a chapter is opened", async () => {
		const { narrator, said, end, status } = setUp({ 0: ["a"], 1: ["b"] });
		const starting = narrator.start(0, start);
		narrator.pause();
		await starting;
		expect(said).toEqual([]);
		expect(status()).toBe("paused");
		narrator.resume();
		await vi.waitFor(() => expect(said).toEqual(["a"]));

		// Between two chapters it doesn't say the end of the first one again.
		const ending = end();
		narrator.pause();
		await ending;
		expect(status()).toBe("paused");
		narrator.resume();
		await vi.waitFor(() => expect(said).toEqual(["a", "b"]));
	});

	it("goes to the next chapter also when the voice is changed just then", async () => {
		const { narrator, said, end } = setUp({ 0: ["a"], 1: ["b"] });
		await narrator.start(0, start);
		const ending = end();
		narrator.again();
		await ending;
		expect(said).toEqual(["a", "b"]);
	});

	it("says corrected words from the next sentence on", async () => {
		const chapters: Record<number, string[]> = { 0: ["a", "b", "c"] };
		const { narrator, said, end } = setUp(chapters);
		await narrator.start(0, { blockIndex: 1, offset: 0 });
		chapters[0] = ["A", "B", "C"];
		await narrator.renew(0);
		expect(said).toEqual(["b"]);
		expect(narrator.getState().place?.saying.text).toBe("B");
		await end();
		expect(said).toEqual(["b", "C"]);
	});

	it("takes the newest of two changes, and stays where it was", async () => {
		const chapters: Record<number, string[]> = { 0: ["a", "b"] };
		const { narrator, said, end } = setUp(chapters);
		await narrator.start(0, start);
		const count = narrator.getState().place?.count;
		chapters[0] = ["1a", "1b"];
		const first = narrator.renew(0);
		chapters[0] = ["2a", "2b"];
		await Promise.all([first, narrator.renew(0)]);
		expect(narrator.getState().place?.count).toBe(count);
		await end();
		expect(said).toEqual(["a", "2b"]);
	});

	it("forgets the old place when it starts somewhere else", async () => {
		const { narrator } = setUp({ 0: ["a"], 5: ["b"] });
		await narrator.start(0, start);
		const starting = narrator.start(5, start);
		expect(narrator.getState().place).toBeNull();
		await starting;
		expect(narrator.getState().place?.chapter.index).toBe(5);
	});

	it("can be closed when there was nothing to read", async () => {
		const { narrator } = setUp({});
		await narrator.start(0, start);
		expect(narrator.getState().problem).not.toBeNull();
		narrator.stop();
		expect(narrator.getState()).toMatchObject({ status: "off", problem: null });
	});

	it("doesn't stop for a time that was over during a pause", async () => {
		const { narrator, said, end, status } = setUp({ 0: ["a", "b", "c"] });
		await narrator.start(0, start);
		narrator.setSleep(Date.now() - 1);
		narrator.pause();
		narrator.resume();
		await end();
		expect(status()).toBe("speaking");
		narrator.setSleep(Date.now() - 1);
		narrator.step(1);
		expect(said).toEqual(["a", "a", "b", "c"]);
	});

	it("tells its place again after a pause", async () => {
		const { narrator, places } = setUp({ 0: ["a"] });
		await narrator.start(0, start);
		narrator.pause();
		narrator.resume();
		expect(places).toEqual(["0:0", "0:0"]);
	});

	it("can be stopped in a browser without voices", () => {
		vi.stubGlobal("window", {});
		const narrator = new Narrator({
			load: async () => null,
			onPlace: () => {},
			voice: () => ({ rate: 1, voice: null }),
		});
		expect(() => narrator.stop()).not.toThrow();
	});

	it("forgets a chapter that arrives after it was stopped", async () => {
		const { narrator, said, status } = setUp({ 0: ["a"] });
		const starting = narrator.start(0, start);
		narrator.stop();
		await starting;
		expect(said).toEqual([]);
		expect(status()).toBe("off");
	});
});
