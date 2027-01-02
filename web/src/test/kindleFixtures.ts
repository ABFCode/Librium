// "The Hill Road", a small made-up book that Spine is tested with, too.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const kindleFile = (name: "newer.azw3" | "older.mobi") =>
	new Uint8Array(readFileSync(join(import.meta.dirname, "fixtures", name)));

/** As the Kindle store sells them: its header says that the text is encrypted. */
export const protectedKindleFile = () => {
	const bytes = kindleFile("older.mobi");
	const view = new DataView(bytes.buffer, bytes.byteOffset);
	const firstRecord = view.getUint32(78);
	view.setUint16(firstRecord + 12, 2);
	return bytes;
};
