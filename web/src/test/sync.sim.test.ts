import type { Script } from "node:vm";
import { beforeAll, expect, test } from "vitest";
import { bundleDevice } from "./sim/bundle";
import { loadServer, makePlan, play, shrink } from "./sim/play";
import { Broken } from "./sim/world";

// Two or three devices with the app's real code for syncing, against the real
// server functions, do what comes into their heads. In the end all of them show the
// same, and nothing is lost, back from the dead, or in the wrong place.
//
// SIM_RUNS and SIM_SEED for a longer search. A failure is made as short as possible
// and printed with all that happened.

const RUNS = Number(process.env.SIM_RUNS ?? 30);
const FIRST = Number(process.env.SIM_SEED ?? 1);
const LENGTH = Number(process.env.SIM_LENGTH ?? 60);

let code: Script;
beforeAll(async () => {
	[code] = await Promise.all([bundleDevice(), loadServer()]);
}, 60_000);

// What went wrong before, each found by the search below. a and b choose among what
// there is: 0 is the first book, bookmark, shelf or status.
// With this seed the network is as slow as it takes, and with the next ones not.
type Story = [name: string, seed: number, ...steps: (string | number)[][]];
const STORIES: Story[] = [
	[
		"a device that was on an earlier version when the book got a newer file",
		1,
		[0, "goToBook"],
		[1, "goToBook"],
		[0, "wait", 0.9],
		[0, "read"],
		[0, "mark"],
		[0, "wait", 0.9],
		[1, "goToLibrary"],
		[1, "olderApp"],
		[0, "updateBook"],
		[0, "wait", 0.9],
	],
	[
		"what was read offline with an earlier version, before the newer file",
		1,
		[0, "goToBook"],
		[1, "goToBook"],
		[0, "wait", 0.9],
		[1, "offline"],
		[1, "read"],
		[1, "mark"],
		[1, "goToLibrary"],
		[1, "olderApp"],
		[0, "updateBook"],
		[0, "wait", 0.9],
		[1, "online"],
		[1, "wait", 0.9],
	],
	[
		"a newer file keeps what was saved, here and where the old one is open",
		1,
		[0, "goToBook"],
		[1, "goToBook"],
		[0, "wait", 0.9],
		[0, "read"],
		[0, "mark"],
		[0, "highlight"],
		[0, "wait", 0.9],
		[0, "updateBook"],
		[0, "wait", 0.9],
	],
	[
		"what was saved in the old file while another device got the newer one",
		1,
		[0, "goToBook"],
		[1, "goToBook"],
		[0, "wait", 0.9],
		[1, "offline"],
		[1, "read"],
		[1, "mark"],
		[1, "highlight"],
		[0, "updateBook"],
		[0, "wait", 0.9],
		[0, "goToBook"],
		[0, "wait", 0.9],
		[1, "online"],
		[1, "wait", 0.9],
	],
	[
		"how the reader looks is sent by the library after the app was closed",
		1,
		[0, "goToBook"],
		[0, "wait", 0.7],
		[0, "setLook"],
	],
	[
		"a second account on a device doesn't take over the first one's look",
		1,
		[0, "switchUser"],
		[0, "goToBook"],
		[0, "wait", 0.7],
		[0, "setLook"],
	],
	[
		"a shelf deleted while it is being created stays deleted",
		1,
		[0, "makeShelf"],
		[0, "deleteShelf"],
	],
	[
		"a book taken off a shelf is taken off once, and not again without end",
		1,
		[0, "makeShelf"],
		[0, "addToShelf"],
		[0, "wait", 0.7],
		[0, "takeFromShelf"],
		[0, "wait", 0.7],
	],
	[
		"a book put on a shelf by two devices at once can be taken off again",
		50,
		[0, "makeShelf"],
		[0, "wait", 0.7],
		[0, "addToShelf"],
		[1, "addToShelf"],
		[0, "takeFromShelf"],
	],
	[
		"a status sent again without need doesn't turn away a newer one",
		21_891,
		[0, "setStatus", 0.6, 0.16],
		[0, "wait", 0.69],
		[1, "setStatus", 0.23, 0.73],
		[1, "setStatus", 0.5, 0.65],
	],
	[
		"two tabs agree about a deleted bookmark",
		1,
		[0, "goToBook"],
		[0, "wait", 0.7],
		[0, "mark"],
		[0, "openTab", 0.5],
		[0, "wait", 0.7],
		[0, "deleteMark"],
		[0, "wait", 0.7],
	],
	[
		"a tab without a connection leaves a book alone that another one added",
		1,
		[0, "openTab", 0],
		[0, "wait", 0.7],
		[0, "tabSilent", 0, 0.2],
		[0, "importBook", 0, 0.9],
		[0, "wait", 0.99],
	],
	[
		"two tabs agree about a new title",
		1,
		[0, "openTab", 0],
		[0, "wait", 0.7],
		[0, "tabSilent", 0, 0.2],
		[0, "retitle", 0, 0.9],
		[0, "wait", 0.7],
	],
	[
		"a shelf renamed under the version before keeps its new name",
		1,
		[0, "offline"],
		[0, "shelfFromBefore", 0],
	],
	[
		"a shelf deleted under the version before stays deleted",
		1,
		[0, "offline"],
		[0, "shelfFromBefore", 0.4],
	],
	[
		"a book taken off a shelf under the version before stays off",
		1,
		[0, "offline"],
		[0, "shelfFromBefore", 0.7],
	],
	[
		"a change to a book that was deleted is given up",
		1,
		[0, "setStatus"],
		[0, "deleteBook"],
		[0, "wait", 0.7],
	],
];
for (const [name, first, ...steps] of STORIES) {
	test(name, async () => {
		for (let seed = first; seed < first + 5; seed++) {
			await play(
				{
					seed,
					devices: 2,
					steps: steps.map(([device, does, a = 0, b = 0.2]) => ({
						device: device as number,
						does: does as string,
						a: a as number,
						b: b as number,
					})),
				},
				code,
			);
		}
	}, 30_000);
}

test(
	"any order of things on several devices ends well",
	async () => {
		const failures: string[] = [];
		for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
			const plan = makePlan(seed, LENGTH);
			try {
				await play(plan, code);
			} catch (error) {
				if (!(error instanceof Broken)) {
					throw error;
				}
				const short = await shrink(plan, code);
				const log: string[] = [];
				const message = await play(short, code, log).then(
					() => error.message,
					(last: Error) => last.message,
				);
				failures.push(
					`seed ${seed}: ${message}\n${log.join("\n")}\nplan ${JSON.stringify(short)}`,
				);
				if (failures.length >= Number(process.env.SIM_FAILURES ?? 1)) {
					break;
				}
			}
		}
		expect(failures.join("\n\n")).toBe("");
	},
	RUNS * 5000 + 60_000,
);
