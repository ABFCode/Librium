// Shared corpus-test helpers: real testbooks (dev machines only — the
// copyrighted files are gitignored) and a synthetic 1x1 PNG.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blockToText } from "../lib/blockText";
import type { EpubPayload } from "../lib/epub";

export const TESTBOOKS_DIR = join(__dirname, "../../../testbooks");

export const testbook = (name: string) =>
	new Uint8Array(readFileSync(join(TESTBOOKS_DIR, name)));

export { DOT_PNG } from "./listedBook";

/** All the text of a parsed book. */
export const payloadText = (payload: EpubPayload) =>
	payload.sectionBlocks
		.flatMap((section) => section.blocks.map(blockToText))
		.join("\n");
