// What the pages say unless someone asks for their own words: anyone who walks
// past the screen can read it.
const PARAGRAPHS = [
	"There is a particular quiet that belongs to an open book. It is not the quiet of an empty room, because someone has just been here, and will be back before long. The chair is still warm and the page has not had time to forget.",
	"Every reader leaves a book in the middle of something. A door is half open, a letter has not been answered, a boat is still a long way from the shore. None of it moves until you do.",
	"Some people fold the corner. Some use a ticket, a leaf, a receipt for bread. The place is the same whatever keeps it, and it is always exactly as far as you have come.",
	"The pages on the left are the ones you know. They have grown thicker than you remember, one evening at a time, and they lie a little easier than the rest because they have been turned before.",
	"The pages on the right are nobody's business yet. They keep their own counsel. A good one will let you look at how many there are, and will not say a word about what is in them.",
	"Light moves over a table slowly enough that you never see it go. You look up at the end of a chapter and it has crossed the wood, climbed the cover and reached the edge of the paper.",
	"It is no use hurrying. A long story is a long walk with someone whose company you like, and the best of it is often the stretch where very little seems to happen.",
	"So the book waits. It is good at waiting. It was made to be closed and opened, left on trains and beside beds, and to begin again at the very word where you stopped.",
];

const from = (start: number, count: number) =>
	Array.from(
		{ length: count },
		(_, i) => PARAGRAPHS[(start + i) % PARAGRAPHS.length],
	);

/** The same chapter always gets the same pages. */
export const standInPages = (chapter: number) => ({
	left: from(chapter * 3 + 4, 9),
	right: from(chapter * 3, 9),
});
