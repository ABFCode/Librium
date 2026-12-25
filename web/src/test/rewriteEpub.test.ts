import { existsSync } from "node:fs";
import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildFixtureEpub } from "../../e2e/fixtureEpub";
import { parseEpubToPayload } from "../lib/epub";
import { rewriteEpubBytes } from "../lib/rewriteEpubCore";
import {
	DOT_PNG,
	payloadText,
	TESTBOOKS_DIR,
	testbook,
} from "./corpusFixtures";

// Round-trip: the exported file must carry the edited identity when parsed
// back, and its content must survive the rewrite unharmed.

// A book whose cover page is a drawn (SVG) page: the page itself points at
// the cover image file, so that file is content, not just metadata.
const OLD_COVER = Uint8Array.from([...DOT_PNG, 0]); // same image, own length
function buildSvgCoverEpub() {
	const xhtml = (title: string, body: string) =>
		strToU8(
			`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`,
		);
	return zipSync({
		mimetype: [strToU8("application/epub+zip"), { level: 0 }],
		"META-INF/container.xml": strToU8(
			'<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
		),
		"OEBPS/content.opf": strToU8(
			'<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">svg-cover</dc:identifier><dc:title>Drawn Cover</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml" properties="svg"/><item id="cover-img" href="art/front.png" media-type="image/png" properties="cover-image"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="cover-page"/><itemref idref="c1"/></spine></package>',
		),
		"OEBPS/nav.xhtml": strToU8(
			'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="cover.xhtml">Cover</a></li><li><a href="c1.xhtml">Chapter One</a></li></ol></nav></body></html>',
		),
		"OEBPS/cover.xhtml": xhtml(
			"Cover",
			'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 600 900"><image width="600" height="900" xlink:href="art/front.png"/></svg>',
		),
		"OEBPS/c1.xhtml": xhtml(
			"Chapter One",
			"<h1>Chapter One</h1><p>The only chapter of the drawn-cover book.</p>",
		),
		"OEBPS/art/front.png": OLD_COVER,
	});
}

// A source that describes itself in every way EPUB3 allows: typed titles
// with a sort key, two creators with roles, two descriptions, and a series
// given both as a collection and as calibre metadata. An export must not let
// any of it leak past the edited identity.
function buildRichMetadataEpub() {
	const xhtml = (title: string, body: string) =>
		strToU8(
			`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`,
		);
	return zipSync({
		mimetype: [strToU8("application/epub+zip"), { level: 0 }],
		"META-INF/container.xml": strToU8(
			'<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
		),
		"content.opf": strToU8(
			'<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">rich</dc:identifier><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>' +
				'<dc:title id="t1">Stale Main Title</dc:title><meta refines="#t1" property="title-type">main</meta><meta refines="#t1" property="file-as">Main Title, Stale</meta>' +
				'<dc:title id="t2">Stale Subtitle</dc:title><meta refines="#t2" property="title-type">subtitle</meta>' +
				'<dc:creator id="a1">Stale Author</dc:creator><meta refines="#a1" property="role" scheme="marc:relators">aut</meta><meta refines="#a1" property="file-as">Author, Stale</meta>' +
				'<dc:creator id="a2">Stale Coauthor</dc:creator>' +
				"<dc:description>Stale description one.</dc:description><dc:description>Stale description two.</dc:description>" +
				'<meta property="belongs-to-collection" id="col">Stale Collection</meta><meta refines="#col" property="collection-type">series</meta><meta refines="#col" property="group-position">7</meta>' +
				'<meta name="calibre:series" content="Stale Calibre Series"/><meta name="calibre:series_index" content="3"/>' +
				'</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>',
		),
		"nav.xhtml": strToU8(
			'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Chapter One</a></li></ol></nav></body></html>',
		),
		"c1.xhtml": xhtml(
			"Chapter One",
			"<h1>Chapter One</h1><p>Body text that never mentions the metadata.</p>",
		),
	});
}

// The package document of an exported file, as text.
const packageDocument = (epub: Uint8Array) => {
	const entry = Object.entries(unzipSync(epub)).find(([name]) =>
		name.endsWith(".opf"),
	);
	return entry ? new TextDecoder().decode(entry[1]) : "";
};

describe("rewriteEpubBytes", () => {
	it("replaces every layer of a richly described source's identity", () => {
		const out = rewriteEpubBytes(buildRichMetadataEpub(), {
			title: "Fresh Title",
			author: "Fresh Author",
			series: "Fresh Series",
			seriesIndex: "2",
			description: "Fresh description.",
		});
		const payload = parseEpubToPayload(out);
		expect(payload.metadata.title).toBe("Fresh Title");
		expect(payload.metadata.authors).toEqual(["Fresh Author"]);
		expect(payload.metadata.series).toBe("Fresh Series");
		expect(payload.metadata.seriesIndex).toBe("2");
		// Nothing of the source's own description survives anywhere in the
		// package document: no subtitle, sort key, coauthor, second description
		// or second spelling of the series.
		expect(packageDocument(out)).toContain("Fresh description.");
		expect(packageDocument(out)).not.toContain("Stale");
	});

	it("clears every layer of a richly described source's identity", () => {
		const out = rewriteEpubBytes(buildRichMetadataEpub(), {});
		const opf = packageDocument(out);
		// Title never clears, so the source's main title is all that remains.
		expect(parseEpubToPayload(out).metadata.title).toBe("Stale Main Title");
		expect(opf).not.toContain("Stale Author");
		expect(opf).not.toContain("Stale Coauthor");
		expect(opf).not.toContain("Stale description");
		expect(opf).not.toContain("Stale Collection");
		expect(opf).not.toContain("Stale Calibre Series");
	});

	it("puts the new cover on a drawn cover page, too", () => {
		const out = rewriteEpubBytes(
			buildSvgCoverEpub(),
			{ title: "Drawn Cover" },
			{ bytes: DOT_PNG, mediaType: "image/png" },
		);
		const payload = parseEpubToPayload(out);
		// The replacement is the book's cover...
		expect(payload.cover?.bytes.length).toBe(DOT_PNG.length);
		expect(payload.sections.length).toBe(
			parseEpubToPayload(buildSvgCoverEpub()).sections.length,
		);
		// ...and the page inside the book shows it.
		const files = unzipSync(out);
		const drawn = Object.values(files)
			.map((bytes) => new TextDecoder().decode(bytes))
			.find((text) => text.includes("<svg"));
		const name = drawn
			?.match(/href="([^"]+\.png)"/)?.[1]
			?.split("/")
			.pop();
		const shown = Object.entries(files).find(([path]) =>
			path.endsWith(`/${name}`),
		);
		expect(shown?.[1].length).toBe(DOT_PNG.length);
	});

	it("bakes edited metadata and a replaced cover into the output", () => {
		const out = rewriteEpubBytes(
			buildFixtureEpub("Clockwork Draft"),
			{
				title: "The Clockwork Orchard",
				author: "Mira Vale",
				series: "Orchard Stories",
				seriesIndex: "1",
				description: "A wholly invented metadata fixture.",
			},
			{ bytes: DOT_PNG, mediaType: "image/png" },
		);
		const payload = parseEpubToPayload(out);
		expect(payload.metadata.title).toBe("The Clockwork Orchard");
		expect(payload.metadata.authors).toEqual(["Mira Vale"]);
		expect(payload.metadata.series).toBe("Orchard Stories");
		expect(payload.metadata.seriesIndex).toBe("1");
		expect(payload.cover?.bytes.length).toBe(DOT_PNG.length);
		// Content unharmed: same chapters, same prose.
		const original = parseEpubToPayload(buildFixtureEpub("Clockwork Draft"));
		expect(payload.sections.length).toBe(original.sections.length);
		expect(payloadText(payload)).toContain("what are you doing out here");
	});

	it("treats the given metadata as the whole identity — absent fields clear", () => {
		// The local row mirrors identity; a field the user cleared is absent
		// here and must NOT survive from the source file.
		const out = rewriteEpubBytes(buildFixtureEpub("Kept Title"), {});
		const payload = parseEpubToPayload(out);
		// Title never clears (the editor blocks empty titles) — source kept.
		expect(payload.metadata.title).toBe("Kept Title");
		expect(payload.metadata.authors).toEqual([]);
	});

	it("re-exports its own output without losing the cover replacement", () => {
		// The writer relocates covers to its default path; a second export used
		// to collide there (duplicate_href) and silently fall back to raw.
		const first = rewriteEpubBytes(
			buildFixtureEpub("Round Trip"),
			{ title: "Round Trip" },
			{ bytes: DOT_PNG, mediaType: "image/png" },
		);
		const second = rewriteEpubBytes(
			first,
			{ title: "Round Trip 2" },
			{ bytes: DOT_PNG, mediaType: "image/png" },
		);
		const payload = parseEpubToPayload(second);
		expect(payload.metadata.title).toBe("Round Trip 2");
		expect(payload.cover?.bytes.length).toBe(DOT_PNG.length);
	});

	it.skipIf(!existsSync(TESTBOOKS_DIR))(
		"carries a real illustrated book through the writer intact",
		() => {
			const out = rewriteEpubBytes(testbook("alice-se.epub"), {
				title: "Alice, Renamed",
			});
			const payload = parseEpubToPayload(out);
			expect(payload.metadata.title).toBe("Alice, Renamed");
			// All 44 illustrations survive the rebuild.
			expect(payload.images.length).toBe(44);
			expect(payload.sections.length).toBeGreaterThan(10);
		},
	);
});
