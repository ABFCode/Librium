# Library and reader timings

From the web directory, run `node bench/run.mjs` on Linux with the project
dependencies and Playwright Chromium installed. In Ubuntu WSL use
`/home/batman/.local/bin/wsl-job node bench/run.mjs`. The runner bundles
local code into a fresh browser context with a disposable IndexedDB database.
It does not contact the backend or use a signed-in profile.

## From the library to a readable paragraph

Build the app with `pnpm build`, then run `node bench/open.mjs` and
`node bench/open.mjs --offline` from `web`. Prefix each command with
`/home/batman/.local/bin/wsl-job` in Ubuntu WSL. An optional directory
argument selects a saved production build instead of `dist`.

The runner serves the build to Linux Chromium using intercepted requests.
It seeds a disposable account database with 500 books, including a downloaded
novel with 1,000 chapters. No credentials or live backend are needed. The
session check stays pending. By default the simulated socket opens without
answering queries. In offline mode, the socket closes and the browser reports
that it is offline. In both cases static files come from disk.

After the library settles, the runner clicks the title without hovering.
`inViewport` ends at the first animation frame with the expected paragraph
in the viewport. The old page can still obscure it during a transition.
`afterTransition` waits for the fade to end and allows a frame for painting.
These are browser timing estimates. A person may be able to read the words
partway through the fade.

Medians in milliseconds on Chromium 161.0.8219.4, comparing 10cf473 with
the updated reader. Each case has one warm-up, then three samples for a
first open or seven for a saved position. Each sample reloads the library.

| Downloaded book                 | In viewport before | After | Through fade before | After |
| ------------------------------- | -----------------: | ----: | ------------------: | ----: |
| Pending session, first open     |              2,744 |    29 |               2,760 |    34 |
| Pending session, saved position |                268 |    30 |                 564 |    39 |
| Offline, first open             |                128 |    31 |                 424 |    35 |
| Offline, saved position         |                105 |    30 |                 402 |    35 |

In a separate check with a responsive local Convex backend, a signed-in
account and the three-chapter EPUB from `e2e/fixtureEpub.ts`, a click without
hovering took 48 → 17 ms to reach the viewport and 335 → 33 ms through
the fade. With 250 ms of hover first, those numbers were 49 → 24 ms and
339 → 29 ms. Each is a seven-sample median after a warm-up. The production
files were served over localhost with HTTP caching and service workers
disabled. These figures exclude downloading a book to a new device.

The 500-book library requested 314,496 → 230,500 bytes of JavaScript before
the click, measured by gzipping each distinct script. The reader added
46,693 → 46,887 bytes. The fallback EPUB parser and account dialog load
on demand. The service worker still precaches them for offline use, so the
initial PWA install remains about 3 MiB.

The browser test in `src/test/Library.browser.test.tsx` also counts title
renders after replacing a 40-book snapshot and changing one title.
Both cover and list views went from 40 title renders to one. The progress
and status hooks now share one Convex result and one IndexedDB cache write.
Convex already multiplexes identical queries, so removing the duplicate
hook saves client work without implying a second network round trip.

## Sync, downloads and long books

These are two complete runs of the same workloads in Linux Chromium
161.0.8219.4. Each cell gives the two medians in milliseconds in run order.
Each run used a warm-up and three timed samples for writes, parsing and
bulk reads, or seven for the reader calculations, opening a book and the
already current progress check. The baseline was 4540c17 with the old hook
loops extracted for timing. The runner in this directory measures the new
code. Setup, rendering and network time are excluded.

| Operation                                                  |     Before (ms) |    After (ms) |
| ---------------------------------------------------------- | --------------: | ------------: |
| Push 150 highlights and finish queued checks               | 4152.6 / 3831.3 | 279.7 / 227.3 |
| Merge 500 new collections                                  |   331.6 / 365.8 |   19.7 / 16.2 |
| Merge 500 new shelf memberships                            |   302.4 / 279.6 |   47.6 / 21.4 |
| Apply 500 shelf removals                                   |   608.0 / 580.8 |   42.2 / 44.5 |
| Merge 500 new bookmarks                                    |   343.5 / 336.1 |   23.5 / 32.2 |
| Merge 500 new highlights                                   |   257.5 / 227.6 |   30.6 / 27.9 |
| Check 500 old places without downloads                     |   280.0 / 265.8 |   37.0 / 17.2 |
| Fill in 500 missing percentages with known chapter lengths |   945.6 / 869.8 |  142.4 / 92.3 |
| Check 500 current percentages                              |     11.9 / 21.0 |    17.1 / 8.0 |
| Remove 150 downloads with ten empty sections each          | 1127.1 / 1090.4 | 238.3 / 211.1 |
| Store 150 already fetched one-pixel covers                 |   277.6 / 264.3 |   27.7 / 20.6 |
| Open a downloaded book with 3,000 chapters                 |       4.7 / 4.0 |     2.1 / 1.4 |
| Read 3,000 short sections for search                       |   181.8 / 187.6 | 129.1 / 116.7 |
| Compute progress 10,000 times in 3,000 chapters            |   136.6 / 190.9 |     0.9 / 0.9 |
| Look up a chapter 10,000 times in 3,000 chapters           |     98.1 / 97.2 |     0.4 / 0.3 |
| Locate 100 highlights shifted by one paragraph             |   111.6 / 113.0 |     0.6 / 0.7 |
| Parse 3,000 short chapters in a single XHTML file          |   131.0 / 144.8 |  55.9 / 101.9 |
| Parse 150 pages with broken image paths                    |      9.7 / 24.0 |    11.2 / 7.0 |

### What the timings cover

- The push test uses the real queue, IndexedDB and highlight sender. It
  models a fresh list of pending edits after every successful reply, with
  immediate simulated replies. Previously each list waited to run in full.
  In this case the queue now checks 151 keys instead of 11,325 while still
  sending 150 edits. A browser that groups notifications will see a smaller
  saving. The test includes work after the last server reply.
- Incoming merges recheck live records under a write lock. Cover and
  download tests keep a live observer on the books table. The cover case
  isolates storage of a burst. Actual downloads may arrive one at a time.
- Opening ends when the reader has the local chapter and position. The
  progress test includes building cumulative lengths once per sample.
  Highlight recovery tries nearer paragraphs first and can stop when the
  selected words, surrounding text and offset agree. An absent quote still
  requires a scan. Timings under a millisecond have limited precision.
- The current percentage and missing image cases varied too much to claim
  a consistent speedup. Missing images now share a filename index. The
  single-file EPUB exercises many anchors in one document.

### Real EPUB check

In a separate local Chromium comparison, the serialized parse results
matched for all three books, including hashes of image and cover bytes.
These are five-run medians after a warm-up. The books are local fixtures
and are not required for the synthetic benchmark.

| Sections |  Blocks | Before (ms) | After (ms) |
| -------: | ------: | ----------: | ---------: |
|       20 |     930 |        38.0 |       38.4 |
|    1,003 | 128,440 |       607.8 |      567.3 |
|       32 |  66,321 |       729.2 |      692.8 |

These measurements do not establish a large general EPUB speedup. The
remaining costs of cloud transfers, server-side cover URL generation,
React rendering and browser layout need separate end-to-end measurements.
The web changes leave the backend and storage schema unchanged.

## Librium 0.27.0

Medians in milliseconds on one Linux machine using Chromium 161.0.8219.4.
The baseline was main at d3df507 with the original hook loops extracted
into functions for the same workload. The release column includes Spine
0.30 and the reader's rendered paragraph cache.

| Operation                                                 | Baseline | Release |
| --------------------------------------------------------- | -------: | ------: |
| Merge 500 new reading statuses                            |    383.1 |    29.8 |
| Recheck 500 unchanged statuses                            |    254.8 |     0.1 |
| Insert 500 metadata-only books                            |    380.0 |    24.2 |
| Locate the reading position 100 times in 3,000 paragraphs |      4.9 |     1.1 |
| Add 500 books to a shelf                                  |    276.9 |    31.7 |
| Find one pending status among 2,000                       |     40.5 |     0.3 |
| Remove a download with 1,000 empty sections               |     89.3 |     3.8 |

One warm-up precedes seven timed runs, or three for shelf additions and
download removal. Setup and loading the input snapshots are outside the
timer. These synthetic measurements isolate local work. They exclude React
rendering, network time and EPUB parsing. Sub-millisecond results are near
the browser timer's resolution.
