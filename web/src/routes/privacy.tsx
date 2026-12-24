import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
	component: PrivacyPage,
});

// Complete data inventory, in plain language. Short because the app simply
// doesn't collect much.
function PrivacyPage() {
	return (
		<div className="min-h-screen px-6 pb-16 pt-8">
			<div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
				<div>
					<h1 className="text-3xl">Privacy policy</h1>
					<p className="mt-1 text-sm text-[var(--muted-2)]">
						Effective December 2026 · <Link to="/terms">Terms of service</Link>
					</p>
				</div>

				<section className="flex flex-col gap-4 text-sm leading-relaxed text-[var(--muted)]">
					<p>
						Librium stores what it needs to be a reading app that syncs. There
						are no ads, no analytics or tracking scripts, and your data is never
						sold.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">What is stored</h2>
					<p>
						<strong>Account:</strong> your email address, the name you gave, and
						a password hash. Your password itself is never stored.
					</p>
					<p>
						<strong>Library:</strong> your book files and covers, book details,
						reading progress and the kind of device it came from, bookmarks,
						collections, and settings. No other user can see any of it.
					</p>
					<p>
						<strong>Sign-ins:</strong> for each device you sign in on, the
						browser, the internet (IP) address, and the time. This is what keeps
						you signed in. Signing out deletes it for that device. IP addresses
						are also counted to stop people from guessing passwords.
					</p>
					<p>
						<strong>Emails to you:</strong> invites, password links, and address
						confirmations. The emails are deleted after a week. A record of what
						kind was sent, when, and whether it arrived stays with your account.
					</p>
					<p>
						<strong>Running the service:</strong> a record of actions taken on
						your account, such as a suspension, and any notes made while helping
						you. How many people read each day is counted, without recording
						who.
					</p>
					<p>
						<strong>On your device:</strong> the parsed books live in your
						browser's local storage (IndexedDB) so reading works offline.
						Deleting them there never deletes your cloud copy.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">
						What the owner sees
					</h2>
					<p>
						Whoever runs Librium has a page listing each account's email
						address, name, plan, number of books, storage used, when it was last
						used to read, and the browsers it is signed in on. It doesn't show
						which books you have or what you read.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">Payments</h2>
					<p>
						If you subscribe, checkout happens on Polar (polar.sh), the merchant
						of record. Card details go to Polar and its payment processors.
						Librium never sees or stores them. Librium keeps your subscription's
						status, price, and dates, and your customer number at Polar.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">
						Deletion and export
					</h2>
					<p>
						Deleting a book removes it and its files everywhere, immediately.
						You can export every book as an EPUB at any time. If you want your
						whole account and its data deleted, email{" "}
						<a href="mailto:hello@librium.dev">hello@librium.dev</a> and it will
						be done within 30 days.
					</p>
					<p>
						Two things remain after that. Payment records stay, because Polar
						has to keep them for tax, and Librium's copy has no name or email
						address in it. The record of actions stays too, without anything
						that says whose account it was.
					</p>

					<h2 className="mt-2 text-lg text-[var(--ink)]">
						Who else handles data
					</h2>
					<p>
						Cloudflare hosts the site and stores book files. Convex runs the
						database, sign-in, and sync. Resend delivers the emails. They
						process data on Librium's behalf under their own privacy terms.
					</p>
					<p>
						If you look up a book's details, its title, author, or ISBN is sent
						to Open Library and Google Books. Nothing about you goes with it.
					</p>
				</section>
			</div>
		</div>
	);
}
