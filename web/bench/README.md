# Library and reader timings

From the web directory, run `node bench/run.mjs` on Linux with the project
dependencies and Playwright Chromium installed. In Ubuntu WSL use
`/home/batman/.local/bin/wsl-job node bench/run.mjs`. The runner bundles
local code into a fresh browser context with a disposable IndexedDB database.
It does not contact the backend or use a signed-in profile.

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
