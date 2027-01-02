"""Validate the generated snapshot before proposing an automated refresh."""
import gzip
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
with gzip.open(HERE / "gutenberg.bin") as stream:
    books = json.load(stream)
ids = {book[0] for book in books}
assert len(books) == len(ids) > 70000
formats = bytearray(max(ids) // 4 + 1)
for number, title, _, languages, _, size, plain, *_ in books:
    assert title and 0 < size <= 10 * 1024 * 1024 and plain in (0, 1)
    formats[number // 4] |= (plain + 1) << (2 * (number % 4))
assert formats.hex() == json.loads((HERE / "allowed.json").read_text())
seen = set()
summaries = 0
for part in (HERE / "details").glob("part-*.bin"):
    with gzip.open(part) as stream:
        for key, (summary, issued, translators, subjects) in json.load(stream).items():
            assert int(key) // 1000 == int(part.stem[5:])
            seen.add(int(key))
            summaries += bool(summary)
assert seen == ids
for group in json.loads((HERE / "shelves.json").read_text()):
    assert set(group["books"]) <= ids
for release in json.loads((HERE / "releases.json").read_text()):
    assert release["url"].startswith("https://standardebooks.org/ebooks/")
    assert release["title"]
print(f"{len(ids)} editions, {summaries} summaries. Catalog checks passed.")
