import { strToU8, zipSync } from "fflate";

// 1x1 transparent PNG.
export const DOT_PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
	),
	(c) => c.charCodeAt(0),
);

const page = (body: string) =>
	strToU8(
		`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Page</title></head><body>${body}</body></html>`,
	);

/** A book of these pages, in order, with this contents list. */
export const listedBook = (
	pages: Record<string, string>,
	list: [string, string][],
) => {
	const names = Object.keys(pages);
	return zipSync({
		mimetype: [strToU8("application/epub+zip"), { level: 0 }],
		"META-INF/container.xml": strToU8(
			`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
		),
		"content.opf": strToU8(
			`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:chapters</dc:identifier><dc:title>Chapters</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="dot" href="dot.png" media-type="image/png" properties="cover-image"/><item id="map" href="map.png" media-type="image/png"/>${names.map((n) => `<item id="${n}" href="${n}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${names.map((n) => `<itemref idref="${n}"/>`).join("")}</spine></package>`,
		),
		"nav.xhtml": strToU8(
			`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${list.map(([label, href]) => `<li><a href="${href}">${label}</a></li>`).join("")}</ol></nav></body></html>`,
		),
		"dot.png": DOT_PNG,
		"map.png": DOT_PNG,
		...Object.fromEntries(
			names.map((n) => [`${n}.xhtml`, page(pages[n])] as const),
		),
	});
};

/** Eight chapters that only the text names, in three files cut at any place. */
export const NAMES = "MORNING NOON EVENING NIGHT DAWN DUSK RAIN SNOW".split(
	" ",
);
export const unlistedText = NAMES.flatMap((name, i) => [
	`<p>CHAPTER ${i + 1}</p>`,
	`<p>${name}</p>`,
	...Array.from(
		{ length: 60 },
		(_, k) => `<p>${name} ${k}, ${"and it went on for a while ".repeat(9)}</p>`,
	),
]);
export const unlistedBook = () => {
	const third = Math.ceil(unlistedText.length / 3);
	return listedBook(
		{
			cover: `<img src="dot.png" alt="Cover"/>`,
			a: unlistedText.slice(0, third).join(""),
			b: unlistedText.slice(third, 2 * third).join(""),
			c: unlistedText.slice(2 * third).join(""),
		},
		[["Start", "cover.xhtml"]],
	);
};
