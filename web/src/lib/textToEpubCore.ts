import { bookFromText, decodeText } from "@abfcode/spine/text";
import { writeEpub } from "@abfcode/spine/write";
import { NO_READABLE_TEXT_MESSAGE } from "./noText";

// Plain-text/markdown → EPUB bytes. The output rides the entire existing import
// pipeline unchanged — R2 backup, worker parse, shelf, sync, export — so a .txt
// webnovel rip becomes a first-class book. Chapter detection is spine's heuristic
// ruleset (Chapter N, roman, CJK 第N章, markdown headings, ALL-CAPS runs…), biased
// to under-split.

const stripExtension = (name: string) =>
	name.replace(/\.(txt|md|markdown)$/i, "");

export function convertTextToEpub(
	bytes: Uint8Array,
	fileName: string,
): Uint8Array<ArrayBuffer> {
	const { text, problems } = decodeText(bytes);
	if (!text.trim()) {
		throw new Error(NO_READABLE_TEXT_MESSAGE);
	}
	const made = bookFromText([{ name: stripExtension(fileName), text }], {
		// Gutenberg START/END banners are common in rips.
		removeGutenbergNotes: true,
	});
	const written = writeEpub(made);
	// Text that was lost must be visible somewhere.
	for (const problem of [...problems, ...written.problems]) {
		console.warn("[librium] text import warning:", { fileName, problem });
	}
	return written.bytes;
}
