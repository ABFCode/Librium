import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
	component: PrivacyPage,
});

// Complete data inventory, in plain language. It covers what GDPR article 13
// and California's Business and Professions Code 22575 ask for. Nobody has to
// accept it: it informs. Agreement is for the terms.
function PrivacyPage() {
	return (
		<div className="min-h-screen px-6 pb-16 pt-8">
			<div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
				<div>
					<h1 className="text-3xl">Privacy policy</h1>
					<p className="mt-1 text-sm text-[var(--muted-2)]">
						Effective January 2027 · <Link to="/terms">Terms of service</Link>
					</p>
				</div>

				<section className="flex flex-col gap-4 text-sm leading-relaxed text-[var(--muted)]">
					<p>
						Librium is run by one person, who decides what is described here and
						answers at <a href="mailto:hello@librium.dev">hello@librium.dev</a>.
						There are no ads and no tracking, by Librium or anyone else, and
						your data is never sold.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">What is kept</h2>
					<p>
						<strong>Account:</strong> your email address, the name you gave, and
						a password hash. Your password itself is never stored. If you turn
						on two-step sign-in, its key and backup codes are kept encrypted.
					</p>
					<p>
						<strong>Library:</strong> your book files and covers, book details,
						reading progress and the kind of device it came from, bookmarks, the
						words you highlight and your notes to them, corrections you make to
						a book's text, collections, and settings. No other user can see any
						of it.
					</p>
					<p>
						<strong>Sign-ins:</strong> for each device you sign in on, the
						browser, the internet (IP) address, and the time. This keeps you
						signed in, and signing out deletes it for that device. IP addresses
						are also counted to stop people from guessing passwords.
					</p>
					<p>
						<strong>Emails to you:</strong> the emails themselves are deleted
						after a week. A record of what kind was sent, when, and whether it
						arrived stays with your account.
					</p>
					<p>
						<strong>Payments:</strong> if you subscribe, you pay Polar
						(polar.sh), the seller. Librium never sees your card. It keeps your
						subscription's status, price, and dates, and your customer number at
						Polar.
					</p>
					<p>
						<strong>Running the service:</strong> a record of actions taken on
						your account, such as a suspension, and any notes made while helping
						you. The owner sees each account's address, name, plan, storage,
						number of books, when it was last used to read, and its signed-in
						browsers, on a page that doesn't show which books you have.
					</p>
					<p>
						<strong>Problems and speed:</strong> when something goes wrong or
						takes very long, the app reports the error, the page, your browser,
						the app's version, and the last few steps, such as opening a book,
						with your account. It never includes titles, text, file names, or
						passwords. These reports are deleted after 30 days. How long things
						take is only kept as totals per day and browser, with nothing that
						says whose they are.
					</p>
					<p>
						<strong>Reading aloud:</strong> your device does it with its own
						voices, and nothing is sent. Some browsers also offer online voices,
						which send the text they read to their maker. Librium only uses one
						if you pick it.
					</p>
					<p>
						<strong>In your browser:</strong> your books, so that reading works
						offline, and what keeps you signed in. Deleting books there never
						deletes your cloud copy.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">Why</h2>
					<p>
						Your account, library, sign-ins, emails, and payments are needed to
						give you the service you signed up for. Without an email address
						there can be no account. Guarding against abuse, keeping records,
						and finding faults serve Librium's legitimate interest in staying
						safe and working. Nothing is used for profiling or automated
						decisions about you.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">
						Who else handles it
					</h2>
					<p>
						Cloudflare hosts the site and book files, Convex runs the database
						and sign-in, Resend delivers emails, and Polar takes payments. They
						are based in or work from the United States, so your data may be
						handled there. If you look up a book's details, its title, author,
						or ISBN goes to Open Library and Google Books, with nothing about
						you.
					</p>

					<p>
						Discover searches the catalog on your device. When you add a book,
						Librium requests its number from a Project Gutenberg mirror without
						sending your account details. We keep the time of your last request
						and a daily count to limit downloads. Standard Ebooks links open
						their site in a new tab.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">
						How long, and your choices
					</h2>
					<p>
						Everything else stays until you delete it or your account goes.
						Deleting a book removes it and its files everywhere, immediately.
						You can export every book as an EPUB at any time.
					</p>
					<p>
						Write to <a href="mailto:hello@librium.dev">hello@librium.dev</a> to
						get a copy of your data, correct it, object to a use of it, or have
						your account deleted. It will be done within 30 days. After a
						deletion, payment records remain, because Polar must keep them for
						tax, and so does the record of actions, with nothing that says whose
						account it was. In Europe and the UK you can also complain to your
						data protection authority.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">Changes</h2>
					<p>
						The date at the top changes whenever this page does. If a change
						affects how your data is used, you'll get an email before it takes
						effect.
					</p>
				</section>
			</div>
		</div>
	);
}
