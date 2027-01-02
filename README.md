# Librium — Personal Ebook Library & Reader

Librium is a performance‑focused web app for uploading, managing, and reading your personal EPUB library. EPUBs are parsed entirely in the browser; the app ships as a static SPA.

## Stack

* **Web app:** React 19 + TanStack Router + Vite + Tailwind, static SPA (`/web`)
* **Data/Auth:** Convex (with Better Auth) (`/web/convex`)
* **EPUB parsing:** in-browser, via [`@abfcode/spine`](https://www.npmjs.com/package/@abfcode/spine) (TypeScript port of Spine)
* **Storage:** Cloudflare R2 for durable EPUB/cover backups; IndexedDB for parsed books, reader content, and offline state

## Features (current)

* **Local-first reading:** every read is a local IndexedDB read; offline is a first-class mode; R2 holds the master EPUBs for durability and device seeding
* **Discover** lets signed-in readers search a local copy of the Project Gutenberg catalog by title, author or Gutenberg book link, filter by subject and language, and add an EPUB to their own library.
* **Import:** bulk EPUB upload, parsed in a Web Worker in the browser ([`@abfcode/spine`](https://www.npmjs.com/package/@abfcode/spine)); no parser service
* **Library:** the book you are reading lies open at your page; covers or a list, search, sort (incl. series shelves), shelves (Reading / Not started / Finished / Dropped), collections, multi-select bulk actions, per-device download management
* **Reader:** scroll or turn pages (two side by side on wide screens), chapter list with jump to a number or name, whole-book search that keeps later results hidden, bookmarks with their first words, reading times, inline images (paper-backed on dark pages), places that survive any change of font, layout or device
* **Reader settings:** Paper, Sepia, Lamp and Black pages, three typefaces, size, line height, width, spaced or indented paragraphs
* **Metadata:** edit any book's identity; fetch from Open Library / Google Books; NovelUpdates linking with a one-paste companion extension (`extension/`) that clips page + cover past Cloudflare
* **Export:** EPUBs come back out with your edited metadata and cover baked in (spine writer)
* **Sync:** progress, bookmarks, status, and collections sync near-realtime across devices (LWW + tombstones); works offline, reconciles on reconnect
* **Accounts:** email and password, password reset by email, optional two-step sign-in with an authenticator app; an admin page for the site's owner
* **PWA:** installable, offline app shell, persistent-storage request so iOS doesn't evict the library
* **Supporter plan (optional):** cloud-storage quota with a free allowance and a yearly Supporter subscription via Polar (merchant of record); quota gates new uploads only — reading, sync, and export are never limited, and everything runs free/unlimited until the operator configures Polar (`web/docs/billing-setup.md`)

## Quick start (dev)

1) Install dependencies:
```
cd web
pnpm install
```

2) Install Playwright browsers (for UI tests):
```
cd web
pnpm exec playwright install
```
If Playwright reports missing system libraries on Linux, run:
```
cd web
npx playwright install-deps
```

3) Start Convex:
```
cd web
pnpm convex dev
```

4) Start the web app:
```
cd web
pnpm dev
```

EPUBs are parsed in the browser on upload (no separate parser service).

## Refreshing Discover

Discover searches [Project Gutenberg metadata](https://www.gutenberg.org/ebooks/offline_catalogs.html) on the device. The first visit caches a compressed index, including summaries for up to 500 popular editions. Opening a book fetches the relevant details file, which includes available summaries, translators and release dates. The app keeps the ten most recent files for offline use. Home shelves use locally hosted thumbnails. Other books have a generated cover. The [Standard Ebooks feed](https://standardebooks.org/feeds/atom) supplies the latest 15 releases. Readers get those EPUBs from the publisher’s site and import them in Add books.

The Refresh Discover workflow checks weekly and can be run manually. It proposes updated assets in a pull request where the repository allows GitHub Actions to open one. An existing proposal must be reviewed before the next one is created. Run these commands from the repository root with Python 3.11 or later for a manual refresh.

```sh
curl -fL https://www.gutenberg.org/cache/epub/feeds/rdf-files.tar.bz2 -o /tmp/gutenberg-rdf.tar.bz2
curl -fL https://standardebooks.org/feeds/atom/new-releases -o /tmp/standard-releases.xml
python3 web/catalog/build.py /tmp/gutenberg-rdf.tar.bz2
python3 web/catalog/art.py /tmp/standard-releases.xml
```

Keep the generated files in `web/catalog` together. The SHA-256 identifies the RDF archive. The builder includes text works marked public domain in the US, preferring EPUB 3 with images and falling back to the edition without illustrations when needed to fit 10 MiB. The server allowlist maps each included ID to this choice. Deploy Convex before the web app.

### Download delivery

The default Convex action uses the Old Dominion University mirror with a second attempt at gutenberg.pglaf.org. Both routes require an authenticated account, allow one request every three seconds and limit each account to 100 attempts per UTC day. The import queue downloads one file at a time, then uses the existing local reader and private R2 backup.

For Cloudflare Pages with `web` as the project root, set `VITE_CATALOG_EDGE=true` and the same production `VITE_CONVEX_URL` in both the build and function environments. Test on a preview deployment first. The Pages function at `/api/catalog` asks Convex to authorize every POST, including cache hits. Only public mirror files are shared in the edge cache for up to a day. Binary delivery avoids the action’s base64 expansion and keeps the book bytes off the Convex connection. A 1 MiB EPUB takes about 1.33 MiB in base64 before transport compression. The separate private backup is unchanged. Leave the flag unset for Vite development and non-Pages hosting.

## Resetting dev data

```
make convex-reset CONFIRM=RESET
```

## Tests

```
cd web
pnpm test
```

Browser tests run headless by default. To see the browser locally:
```
cd web
VITEST_BROWSER_HEADLESS=false pnpm test:watch
```

To run only browser or node tests:
```
cd web
pnpm test:browser
pnpm test:node
```

E2E smoke tests (Playwright):
```
cd web
pnpm test:e2e
```

## Known limitations

- EPUB, Kindle (`.mobi`, `.azw3`, `.azw`, `.prc`, without copy protection) and plain text (`.txt`, `.md`) only. Kindle and text files are kept as EPUBs.
- A device must download a book once before that book is available offline on that device.

## Status

Active development. Expect breaking changes while the new stack stabilizes.

## License

GNU Affero General Public License v3.0 or later. See `LICENSE`.
