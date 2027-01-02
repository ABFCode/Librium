# How places in a book work

A reading place, a bookmark and a highlight are two numbers: which section, and which paragraph in it. Numbers are quick and exact, but they are only
right in the text they were counted in. Two things can change that text:

1. Librium or `@abfcode/spine` gets better at cutting books into chapters.
2. The book gets a newer file, as a web novel with more chapters does.

So a saved place also says what it counts in, and which words stood there.

## What is saved with a place

- **Its edition** ([edition.ts](../web/convex/edition.ts)): the file, and the numbering, which is how Librium and Spine cut it. No edition means the
  file that the book was added with and today's numbering. Everything saved before editions existed says that, and it is right.
- **Its words** ([placeMark.ts](../web/convex/placeMark.ts)): the start of the paragraph, a little of what stands before and after it, how far into the
  book it is, and the name of its chapter. About 230 bytes. Highlights always had their words.

## The rules

1. **On a device, the places of a book always count in the text that the device has.** When a newer text is stored, the places are carried over in the same
   transaction ([db.ts](../web/src/lib/db.ts), [places.ts](../web/src/lib/places.ts)). What arrives from another device in another edition is translated
   before it is stored.
2. **The same numbers in another edition are another place.** Wherever places are compared, the edition counts.
3. **The server never translates.** It has no text. It keeps what devices send, edition and words included.
4. **Nothing is dropped.** A place whose words aren't in the newer text goes to the chapter of the same name, and if there is none, as far into the book as it
   was. It is shown as "about there".
5. **No guessing.** If the words occur more than once and what stands around them doesn't decide, the place counts as not found.
6. **A place is written only while the text it was looked up in is still there** (`keepHere`). If the book got another text in between, it is looked up again.
7. **A place without words is trusted only if it was made on this device.** One from before places had words can have come from another device, and then it
   may count in a newer file than the text here. The server's has words and takes over.
8. **A Librium from before editions is kept out of a book that was updated.** It has the old text and would take new numbers for that. So the server gives it no
   places of the newer file, and it stays where it is. What is read there is refused with an error: that version keeps it on the device, and the next one sends
   it with its words. Versions that know better say so (`knowsEditions`).
9. **A place that came from the server without words is never given words by guessing.** It may count in the newer file already. When a newer file is saved on a
   device, such places first take the server's words and numbers, in the same transaction. That also covers downloads from the library, where no reader is open.

## Finding words again

[findPlaces.ts](../web/src/lib/findPlaces.ts) goes through the stored text once for all places, so a thousand of them in a book of 4,000 chapters take about a second. Spine can look up words in an EPUB, too. It isn't used, because the
text in Librium is not quite the EPUB's (leftover markup is cleaned up, chapters are found anew), and because the file would have to be opened for it.

Measured on 95 of 950 real books, after a chapter was added at the front of each:

| | Right places |
| --- | --- |
| The old numbers | 79 of 1,140 |
| Words, with Spine's own search | 1,139 of 1,140 |
| Words, with `findPlaces` | 2,279 of 2,280, none wrong |

Finding 24 places took about 30 ms (median).

## Updating a book from a file

In the browser ([updateBook.ts](../web/src/lib/updateBook.ts)):

1. The newer file is read and compared. The dialog says how many chapters are new, where its reader will go on, and what couldn't be found. Nothing has changed yet.
2. Places from before there were words get them, here and on the server, while the old text is still here. That also happens a few seconds after a book is opened,
   once on each device ([describePlaces.ts](../web/src/lib/describePlaces.ts)).
3. The file is uploaded under a key of its own, and the book switches to it in one step on the server ([bookUpdates.ts](../web/convex/bookUpdates.ts)). Until then the
   old file is in place, whatever breaks off. An upload that is never finished is deleted after a day.
4. This device stores the new text and carries its places over.

Other devices see that the book has another file, fetch it and do the same. A device that was offline goes on in its old text. What was read there counts: its
places are sent with their words, and every other device finds them in its own text.

The same happens when a file is added that looks like a newer one of a book in the library, but only after asking. It looks like one if the names are the same apart from a range of
chapters, and, when the text is on the device, if enough of it is in the file ([olderBook.ts](../web/src/lib/olderBook.ts)).

## Changing how books are cut

1. Compare the old and new result on many real books.
2. If sections or paragraphs are counted differently, raise `NUMBERING` in `edition.ts` together with `PARSER_VERSION`. Each device then reads its books again
   and carries all places over.
3. Deploy Convex first. It has to know the new numbering when the first place arrives.

## Later

The older rescue for changed chapter counts (`known`, `byHeadings`, pictures as chapters) can go once no saved place is without words.
