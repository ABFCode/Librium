"""Build Librium's search index from the Project Gutenberg CC0 RDF feed.

curl -fLO https://www.gutenberg.org/cache/epub/feeds/rdf-files.tar.bz2
python3 web/catalog/build.py rdf-files.tar.bz2
"""
import gzip
import json
import hashlib
import re
import sys
import tarfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
NS = {
    "pg": "http://www.gutenberg.org/2009/pgterms/",
    "dc": "http://purl.org/dc/terms/",
    "r": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
}
ABOUT = "{" + NS["r"] + "}about"


def display_name(name):
    parts = name.split(", ")
    if len(parts) < 2:
        return name
    last, first, *suffix = parts
    return " ".join([first, last, *suffix]).strip()


def entry(source):
    book = ET.parse(source).find("pg:ebook", NS)
    if book is None or book.findtext("dc:rights", "", NS) != "Public domain in the USA.":
        return
    if book.findtext("dc:type//r:value", "", NS) != "Text":
        return
    number = int(book.attrib[ABOUT].split("/")[-1])
    title = " ".join(re.sub(r"\$[abnp] ", "", book.findtext("dc:title", "", NS)).split())
    sizes = {f.attrib[ABOUT].split("/")[-1]: int(f.findtext("dc:extent", "0", NS))
             for f in book.findall("dc:hasFormat/pg:file", NS)}
    size = sizes.get(f"{number}.epub3.images", 0)
    plain = not 0 < size <= 10 * 1024 * 1024
    if plain:
        size = sizes.get(f"{number}.epub.noimages", 0)
    if not title or not 0 < size <= 10 * 1024 * 1024:
        return
    authors = [display_name(n.text) for n in book.findall("dc:creator/pg:agent/pg:name", NS) if n.text]
    translators = [display_name(n.text) for n in book.findall("{http://id.loc.gov/vocabulary/relators/}trl/pg:agent/pg:name", NS) if n.text]
    subjects = [n.text for n in book.findall("dc:subject//r:value", NS) if n.text and len(n.text) > 4]
    issued = book.findtext("dc:issued", "", NS)[:10]
    languages = [n.text for n in book.findall("dc:language//r:value", NS)]
    shelves = sorted({n.text.removeprefix("Category: ") for n in
                      book.findall("pg:bookshelf//r:value", NS) if n.text.startswith("Category: ")})
    popularity = int(book.findtext("pg:downloads", "0", NS))
    summary = book.findtext("pg:marc520", "", NS).removesuffix("(This is an automatically generated summary.)").strip()
    return popularity, [number, title, ", ".join(authors), languages, shelves, size, int(plain)], [summary, issued, translators, subjects[:4]]


def build(archive):
    rows = []
    with tarfile.open(archive, "r|bz2") as files:
        for member in files:
            if member.isfile() and member.name.endswith(".rdf"):
                item = entry(files.extractfile(member))
                if item:
                    rows.append(item)
    rows.sort(key=lambda item: (-item[0], item[1][0]))
    # A compact server allowlist from exactly the same snapshot, two bits per ID.
    allowed = bytearray(max(row[0] for _, row, _ in rows) // 4 + 1)
    if len(rows) < 70_000:
        raise ValueError("Incomplete Gutenberg snapshot")
    details = {}
    for rank, (_, row, info) in enumerate(rows):
        number = row[0]
        allowed[number // 4] |= (1 + row[6]) << (2 * (number % 4))
        details.setdefault(number // 1000, {})[number] = info
        if rank < 500 and info[0]:
            row.append(info[0])
    folder = HERE / "details"
    folder.mkdir(exist_ok=True)
    for part, entries in details.items():
        data = json.dumps(entries, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        (folder / f"part-{part}.bin").write_bytes(gzip.compress(data.encode(), mtime=0))
    with open(archive, "rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    print("Archive", digest, "summaries", sum(bool(row[2][0]) for row in rows))
    (HERE / "rdf.sha256").write_text(digest + "\n")
    data = json.dumps([row for _, row, _ in rows], ensure_ascii=False, separators=(",", ":"))
    (HERE / "gutenberg.bin").write_bytes(gzip.compress(data.encode(), mtime=0))
    (HERE / "allowed.json").write_text(json.dumps(allowed.hex()) + "\n")
    print(len(rows), "books", rows[0][1][:6])


if __name__ == "__main__":
    build(sys.argv[1])
