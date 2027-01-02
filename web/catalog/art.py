"""Cache public cover thumbnails for the home shelves. Never fetch reading data."""
import gzip
import hashlib
import json
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ART = HERE / "covers"
ART.mkdir(exist_ok=True)


def cover(url, name):
    path = ART / (name + ".jpg")
    if path.is_file():
        return
    time.sleep(0.7)
    try:
        with urllib.request.urlopen(url, timeout=12) as response:
            data = response.read(300_001)
        if data.startswith(b"\xff\xd8\xff") and len(data) <= 300_000:
            path.write_bytes(data)
        else:
            print("Unavailable image", name)
    except OSError as exc:
        print("Unavailable cover", name, exc)


def standard(xml):
    ns = {"a": "http://www.w3.org/2005/Atom", "m": "http://search.yahoo.com/mrss/"}
    releases = []
    for node in ET.parse(xml).findall("a:entry", ns)[:15]:
        page = node.findtext("a:id", "", ns)
        if not re.fullmatch(r"https://standardebooks\.org/ebooks/[a-z0-9-]+(?:/[a-z0-9_-]+)+", page):
            continue
        thumb = node.find("m:thumbnail", ns)
        key = "se-" + hashlib.sha256(page.encode()).hexdigest()[:16]
        if thumb is not None and thumb.get("url") == page + "/downloads/cover-thumbnail.jpg":
            cover(thumb.get("url"), key)
        releases.append(dict(
            url=page, cover=key, title=node.findtext("a:title", "", ns),
            author=", ".join(n.text for n in node.findall("a:author/a:name", ns) if n.text),
            date=node.findtext("a:published", "", ns)[:10],
            summary=node.findtext("a:summary", "", ns),
        ))
    if not releases:
        raise ValueError("No Standard Ebooks releases found")
    (HERE / "releases.json").write_text(json.dumps(releases, ensure_ascii=False, indent="\t")+"\n")
    return {item["cover"] for item in releases}


def build(xml):
    releases = standard(xml)
    with gzip.open(HERE / "gutenberg.bin") as stream:
        books = json.load(stream)
    ids = {r[0] for r in books}
    picked = {n for group in json.loads((HERE / "shelves.json").read_text()) for n in group["books"]}
    picked.update(r[0] for r in books[:72])
    picked.update(r[0] for r in books if r[2] == "Jane Austen" and "en" in r[3])
    for number in sorted(ids & picked):
        cover(f"https://mirror.cs.odu.edu/gutenberg-epub/{number}/pg{number}.cover.medium.jpg", str(number))
    expected = releases | {str(n) for n in ids & picked}
    for image in ART.glob("*.jpg"):
        if re.fullmatch(r"(?:[0-9]+|se-[a-f0-9]{16})", image.stem) and image.stem not in expected:
            image.unlink()
    print("Cached", len(list(ART.glob("*.jpg"))), "covers for", len(releases), "releases and", len(ids & picked), "Gutenberg books")


if __name__ == "__main__":
    build(sys.argv[1])
