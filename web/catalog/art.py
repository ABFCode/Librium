"""Cache public cover thumbnails for the home shelves. Never fetch reading data."""
import gzip
import json
import time
import urllib.request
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


def build():
    with gzip.open(HERE / "gutenberg.bin") as stream:
        books = json.load(stream)
    ids = {r[0] for r in books}
    picked = {n for group in json.loads((HERE / "shelves.json").read_text()) for n in group["books"]}
    picked.update(r[0] for r in books[:72])
    picked.update(r[0] for r in books if r[2] == "Jane Austen" and "en" in r[3])
    for number in sorted(ids & picked):
        cover(f"https://mirror.cs.odu.edu/gutenberg-epub/{number}/pg{number}.cover.medium.jpg", str(number))
    expected = {str(n) for n in ids & picked}
    for image in ART.glob("*.jpg"):
        if image.stem.isdecimal() and image.stem not in expected:
            image.unlink()
    print("Cached", len(list(ART.glob("*.jpg"))), "covers for", len(ids & picked), "Gutenberg books")


if __name__ == "__main__":
    build()
