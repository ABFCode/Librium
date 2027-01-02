import { createFileRoute, useRouter } from "@tanstack/react-router";
import { ReaderExperience } from "../../components/ReaderExperience";
import { readerStart } from "../../lib/readerStart";
import { typefaceReady } from "../../lib/typeface";

export const Route = createFileRoute("/reader/$bookId")({
	// Starts when someone points at a book. The page they are on stays until it is
	// done, instead of an empty reader.
	loader: async ({ params }) => {
		const [start] = await Promise.all([
			readerStart(params.bookId),
			typefaceReady(),
		]);
		return start;
	},
	preloadStaleTime: 3_000,
	// The place in a book is old as soon as someone reads on.
	gcTime: 0,
	component: ReaderRailRoute,
	// The reader owns the full viewport — its own top bar has the way back,
	// so the app header is suppressed for any route that opts out of chrome.
	staticData: { chrome: false },
});

function ReaderRailRoute() {
	const { bookId } = Route.useParams();
	const start = Route.useLoaderData();
	const router = useRouter();
	return (
		<ReaderExperience
			// Another text is another reader: nothing of the old one fits it.
			key={`${bookId} ${start ? (start.book?.edition ?? "first") : ""}`}
			bookId={bookId}
			start={start}
			onReplaced={() =>
				void router.invalidate({
					filter: ({ routeId }) => routeId === Route.id,
				})
			}
		/>
	);
}
