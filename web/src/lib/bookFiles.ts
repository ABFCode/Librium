// What can be added, by name. Apart from the converters, which are large and
// load only when there is something to convert.

// The newer format first: it has more of the book's look.
const KINDLE = ["azw3", "azw", "mobi", "prc"];

const extensionOf = (name: string) =>
	/\.([^./\\]+)$/.exec(name)?.[1].toLowerCase() ?? "";

export const isKindleFile = (name: string) =>
	KINDLE.includes(extensionOf(name));

/** Becomes an EPUB before anything else happens to it. */
export const needsConversion = (name: string) =>
	isKindleFile(name) || ["txt", "md", "markdown"].includes(extensionOf(name));

export const isBookFile = ({ name }: File) =>
	extensionOf(name) === "epub" || needsConversion(name);

/**
 * Book folders often hold the same book as an EPUB and for Kindle, under one
 * name. It is added once, from the best of them.
 */
export const withoutKindleCopies = (
	files: { file: File; path: string }[],
): File[] => {
	const rank = (path: string) => KINDLE.indexOf(extensionOf(path));
	const stem = (path: string) => path.replace(/\.[^.]+$/, "");
	const best = new Map<string, number>();
	for (const { path } of files) {
		if (extensionOf(path) === "epub" || isKindleFile(path)) {
			const known = best.get(stem(path)) ?? KINDLE.length;
			best.set(stem(path), Math.min(known, rank(path)));
		}
	}
	return files
		.filter(
			({ path }) => !isKindleFile(path) || best.get(stem(path)) === rank(path),
		)
		.map(({ file }) => file);
};
