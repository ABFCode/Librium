// What people do on the simulated devices, and what has to be true of it.
import type { Script } from "node:vm";
import { convexTest } from "convex-test";
import { api, internal } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import schema from "../../../convex/schema";
import type { Shown } from "./device";
import { chapterAt, countOf, fileOf, hashOf, indexIn, wordsOf } from "./text";
import { Broken, Clock, Device, type Page, randomFrom, Server } from "./world";

const modules = import.meta.glob("../../../convex/**/*.{js,ts}");
/** Once, before time is made up: the server would load them as it needs them. */
export const loadServer = () =>
	Promise.all(
		[
			"books",
			"bookmarks",
			"bookUpdates",
			"collections",
			"highlights",
			"textRules",
			"userBooks",
			"userSettings",
		].map((name) => modules[`../../../convex/${name}.ts`]()),
	);

export type Step = { device: number; does: string; a: number; b: number };
export type Plan = { seed: number; devices: number; steps: Step[] };

// How often each thing is done.
const DOES: Record<string, number> = {
	read: 14,
	mark: 6,
	renameMark: 4,
	deleteMark: 4,
	setLook: 4,
	setStatus: 6,
	makeShelf: 3,
	renameShelf: 3,
	deleteShelf: 1.5,
	addToShelf: 6,
	takeFromShelf: 4,
	highlight: 5,
	noteHighlight: 4,
	deleteHighlight: 2,
	correct: 3,
	changeCorrection: 3,
	deleteCorrection: 1.5,
	deleteBook: 0.3,
	goToLibrary: 9,
	goToBook: 12,
	offline: 6,
	online: 9,
	silent: 4,
	speaks: 5,
	close: 7,
	open: 12,
	openTab: 3,
	tabSilent: 2,
	tabSpeaks: 2,
	retitle: 1.5,
	importBook: 1,
	updateBook: 7,
	olderApp: 3,
	hide: 2,
	show: 4,
	switchUser: 1,
	wait: 22,
};
const WAITS = [0, 10, 60, 200, 700, 1500, 4000, 16_000, 70_000];

export const makePlan = (seed: number, length = 60): Plan => {
	const random = randomFrom(seed);
	const total = Object.values(DOES).reduce((sum, often) => sum + often, 0);
	const pick = () => {
		let at = random() * total;
		for (const [does, often] of Object.entries(DOES)) {
			at -= often;
			if (at < 0) {
				return does;
			}
		}
		return "wait";
	};
	const devices = random() < 0.7 ? 2 : 3;
	return {
		seed,
		devices,
		steps: Array.from({ length }, () => ({
			device: Math.floor(random() * devices),
			does: pick(),
			a: random(),
			b: random(),
		})),
	};
};

const USERS = ["ann", "ben"];
const STATUSES = ["reading", "finished", "want", "abandoned", null] as const;

/** One change to a value that the last one decides, and what was known then. */
type Change = {
	key: string;
	value: string;
	device: Device;
	// Everything this one replaced knowingly.
	knew: Set<Change>;
};

export const play = async (plan: Plan, code: Script, log: string[] = []) => {
	const random = randomFrom(plan.seed + 1);
	const clock = new Clock();
	const pages = new Set<Page>();
	try {
		// ── The server and what is on it ───────────────────────────────────────
		const backend = convexTest(schema, modules);
		const books = await backend.run(async (ctx) => {
			const made: Record<string, string[]> = {};
			for (const [i, name] of USERS.entries()) {
				const ownerId = await ctx.db.insert("users", {
					authProvider: "better-auth",
					externalId: name,
					createdAt: 1,
				});
				made[name] = [];
				for (let k = 0; k < 3 - i; k++) {
					made[name].push(
						await ctx.db.insert("books", {
							ownerId,
							title: `${name} ${k}`,
							sectionCount: countOf(0),
							contentHash: hashOf(0),
							createdAt: 1,
							updatedAt: 1,
						}),
					);
				}
			}
			return made;
		});
		const as = Object.fromEntries(
			USERS.map((name) => [name, backend.withIdentity({ subject: name })]),
		);
		const server = new Server(
			clock,
			async (user, kind, name, args) => {
				if (name === "books:deleteBook") {
					return as[user].mutation(
						internal.books.deleteBookData,
						args as never,
					);
				}
				const [file, method] = name.split(":") as ["books", "listByOwner"];
				const client = as[user] as unknown as Record<
					typeof kind,
					(reference: unknown, args: object) => Promise<unknown>
				>;
				const answer = await client[kind](api[file][method], args);
				if (kind === "mutation") {
					log.push(
						`${stamp()}        server: ${name} ${JSON.stringify(args)} -> ${JSON.stringify(answer)}`,
					);
				}
				return answer;
			},
			random,
			random() < 0.5 ? 0 : 0.05,
		);
		const began = clock.now;
		const stamp = () => `${((clock.now - began) / 1000).toFixed(2)}s `;
		const slow = random() < 0.3 ? 3000 : 150;
		const devices = Array.from(
			{ length: plan.devices },
			(_, i) =>
				new Device(
					`D${i}`,
					server,
					i === 0 ? 0 : Math.round((random() - 0.5) * 600_000),
					code,
					"ann",
					() => 10 + random() * slow,
				),
		);

		// ── What was done, to compare with what is there in the end ────────────
		const changes = new Map<string, Change[]>();
		const lastHere = new Map<string, Change>();
		const isUnique = (key: string) => !/^(status|member)/.test(key);
		const change = (
			device: Device,
			key: string,
			value: string,
			shown: string | undefined,
		) => {
			const all = changes.get(key) ?? [];
			changes.set(key, all);
			const knew = new Set<Change>();
			const learn = (one: Change | undefined) => {
				if (one) {
					knew.add(one);
					for (const older of one.knew) {
						knew.add(older);
					}
				}
			};
			learn(lastHere.get(`${device.name} ${key}`));
			const same = all.filter((one) => one.value === shown);
			// "Reading" can have been set by several, and nothing by nobody. Then only
			// the own ones are sure.
			const isSure =
				same.length === 1 &&
				shown !== "null" &&
				shown !== "false" &&
				shown !== "undefined";
			if ((isUnique(key) && shown !== "undefined") || isSure) {
				learn(same.at(-1));
			}
			const made = { key, value, device, knew };
			all.push(made);
			lastHere.set(`${device.name} ${key}`, made);
		};
		/** Not one that something else replaced knowingly. */
		const checkLast = (key: string, value: string | undefined) => {
			const all = changes.get(key);
			if (!all?.length) {
				return;
			}
			const replaced = new Set(all.flatMap(({ knew }) => [...knew]));
			const possible = all.filter((one) => !replaced.has(one));
			if (!possible.some((one) => one.value === value)) {
				throw new Broken(
					`${key} is ${value}, but should be ${possible.map((one) => `${one.value} (${one.device.name})`).join(" or ")}`,
				);
			}
		};
		type Mark = { book: string; user: string; section: number; label?: string };
		const marks = new Map<string, Mark>();
		const deletedMarks = new Set<string>();
		const shelves = new Map<string, string>();
		const deletedShelves = new Set<string>();
		const corrections = new Map<string, { book: string; user: string }>();
		const deletedCorrections = new Set<string>();
		const highlights = new Map<string, { book: string; at: number }>();
		const deletedHighlights = new Set<string>();
		const deletedBooks = new Set<string>();
		// How many newer files each book got.
		const files = new Map<string, number>();
		// Where the only file of a book is.
		const uploads = new Map<string, Device>();
		// Bookmarks and shelves that a device deleted must not come back on it.
		const goneOn = new Map<string, Set<string>>();
		const gone = (device: Device) => {
			const set = goneOn.get(device.name) ?? new Set();
			goneOn.set(device.name, set);
			return set;
		};
		let count = 0;
		let problem: Broken | null = null;

		const placeOf = (shown: Shown) => {
			const place = shown.reader?.place.effectiveProgress;
			return place
				? `${chapterAt(shown.edition, place.sectionIndex)}`
				: undefined;
		};
		const lastPlace = new WeakMap<Page, { book?: string; value?: string }>();
		const watch = (device: Device) => (shown: Shown, page: Page) => {
			const set = gone(device);
			for (const { clientKey } of shown.reader?.marks.bookmarks ?? []) {
				if (set.has(clientKey)) {
					problem ??= new Broken(
						`bookmark ${clientKey} came back on ${device.name}, where it was deleted`,
					);
				}
			}
			for (const { clientKey, deletedAt } of shown.reader?.highlights
				.highlights ?? []) {
				if (!deletedAt && set.has(clientKey)) {
					problem ??= new Broken(
						`highlight ${clientKey} came back on ${device.name}, where it was deleted`,
					);
				}
			}
			const { corrections } = shown.library ?? shown.reader ?? {};
			for (const { clientKey, deletedAt } of corrections?.rules ?? []) {
				if (!deletedAt && set.has(clientKey)) {
					problem ??= new Broken(
						`correction ${clientKey} came back on ${device.name}, where it was deleted`,
					);
				}
			}
			for (const { clientKey } of shown.library?.shelves.collections ?? []) {
				if (set.has(clientKey)) {
					problem ??= new Broken(
						`shelf ${clientKey} came back on ${device.name}, where it was deleted`,
					);
				}
			}
			// An older place in place of a newer one, if only for a moment.
			const value = placeOf(shown);
			const before = lastPlace.get(page);
			if (value !== undefined && shown.bookId) {
				if (before?.book === shown.bookId && before.value !== value) {
					const all = changes.get(`place ${shown.bookId}`) ?? [];
					const now = all.find((one) => one.value === value);
					const then = all.find((one) => one.value === before.value);
					if (now && then?.knew.has(now)) {
						problem ??= new Broken(
							`${device.name} went back from place ${before.value} to ${value}`,
						);
					}
				}
				lastPlace.set(page, { book: shown.bookId, value });
			}
		};
		const open = (device: Device, page: string | null) => {
			pages.add(device.open(page, watch(device)));
		};
		const bookOf = (device: Device, a: number) => {
			// One that was just added elsewhere can't be known before it is listed.
			const listed = device.pages.flatMap(
				({ line }) =>
					(line.answer("books:listByOwner", "{}") as
						| { _id: string }[]
						| undefined) ?? [],
			);
			const own = books[device.user].filter(
				(id) =>
					!deletedBooks.has(id) &&
					(!uploads.has(id) ||
						uploads.get(id) === device ||
						listed.some(({ _id }) => _id === id)),
			);
			return own[Math.floor(a * own.length)];
		};
		const at = <T>(list: T[] | undefined, a: number) =>
			list?.[Math.floor(a * list.length)];

		const act = async ({ device: index, does, a, b }: Step) => {
			const device = devices[index % devices.length];
			const page = device.pages[Math.floor(b * device.pages.length)];
			const { library, bookId = "", isHere } = page?.shown ?? {};
			const reader = isHere ? page?.shown.reader : undefined;
			const { user } = device;
			const say = (what: string) =>
				log.push(`${stamp()}${device.name} ${user} ${does} ${what}`);
			switch (does) {
				case "wait": {
					const ms = WAITS[Math.floor(a * WAITS.length)];
					log.push(`${stamp()}wait ${ms}`);
					await clock.pass(ms);
					return;
				}
				case "offline":
				case "online":
					device.setOnline(does === "online");
					break;
				case "silent":
				case "speaks":
					device.setSilent(does === "silent");
					break;
				case "open":
					if (page) {
						return;
					}
					open(device, a < 0.5 ? null : (bookOf(device, a * 2 - 1) ?? null));
					break;
				case "openTab":
					if (device.pages.length !== 1) {
						return;
					}
					open(device, a < 0.5 ? null : (bookOf(device, a * 2 - 1) ?? null));
					break;
				default:
					if (!page) {
						return;
					}
			}
			switch (does) {
				case "close":
					device.close(page);
					break;
				case "hide":
				case "show":
					device.setVisible(page, does === "show");
					break;
				case "goToLibrary":
					page.app.go({ user, page: null });
					break;
				case "goToBook":
					page.app.go({ user, page: bookOf(device, a) ?? null });
					break;
				case "switchUser":
					for (const one of [...device.pages]) {
						device.close(one);
					}
					device.user = USERS[(USERS.indexOf(user) + 1) % USERS.length];
					open(device, null);
					break;
				// What an earlier version could leave: sent, no answer, then changed.
				case "shelfFromBefore": {
					const then = clock.now - 100_000;
					const what = ["renamed", "deleted", "emptied"][Math.floor(a * 3)];
					const key = `before-${what}`;
					const book = books[user][0];
					say(what);
					const { id, serverTime } = await as[user].mutation(
						api.collections.createCollection,
						{ name: "Old", clientKey: key, createdAt: then },
					);
					shelves.set(key, user);
					change(device, `name ${key}`, "Old", undefined);
					const row = {
						clientKey: key,
						name: "Old",
						createdAt: then,
						nameEditedAt: then,
						syncedServerTime: 0,
						dirty: 1,
					};
					if (what === "renamed") {
						Object.assign(row, { name: "New", nameEditedAt: then + 50 });
						change(device, `name ${key}`, "New", "Old");
					} else if (what === "deleted") {
						Object.assign(row, { deletedAt: then + 50 });
						deletedShelves.add(key);
					} else {
						await as[user].mutation(api.collections.addBookMembership, {
							collectionId: id,
							bookId: book as Id<"books">,
							clientKey: "before",
							createdAt: then,
							baseServerTime: 0,
						});
						change(device, `member ${key} ${book}`, "true", "false");
						change(device, `member ${key} ${book}`, "false", "true");
						Object.assign(row, {
							convexId: id,
							dirty: 0,
							syncedServerTime: serverTime,
						});
						await page.app.leave("collectionBooks", {
							clientKey: "before",
							collectionKey: key,
							bookId: book,
							createdAt: then,
							editedAt: then + 50,
							deletedAt: then + 50,
							syncedServerTime: 0,
							dirty: 1,
						});
					}
					await page.app.leave("collections", row);
					break;
				}
				// As an earlier version, which knew of no words, would have left it.
				case "olderApp":
					say("");
					await page.app.forgetWords();
					break;
				// Done by the server at once. This device has the new text then, or not yet.
				case "updateBook": {
					const book = bookOf(device, a);
					if (!page.line.isSignedIn || !book || uploads.has(book)) {
						return;
					}
					const known = await server.alone(async () => {
						const row = await backend.run((ctx) =>
							ctx.db.get(book as Id<"books">),
						);
						if (!row || fileOf(row.contentHash) > 8) {
							return null;
						}
						const file = fileOf(row.contentHash) + 1;
						await as[user].mutation(internal.bookUpdates.attachUpdate, {
							bookId: row._id,
							contentHash: hashOf(file),
							replaces: row.contentHash,
							verifiedSize: 1,
							sectionCount: countOf(file),
							fileName: "newer.epub",
						});
						return file;
					});
					if (known === null) {
						return;
					}
					files.set(book, known);
					say(`${book} has file ${known}`);
					if (b < 0.5) {
						await page.app.updateBook(book, hashOf(known), hashOf(0));
					}
					break;
				}
				case "tabSilent":
					page.line.down();
					break;
				case "tabSpeaks":
					device.connect();
					break;
				case "retitle":
				case "importBook": {
					// Done by another part of the app, which only tells the server.
					const book = bookOf(device, a);
					const title = `title ${++count}`;
					if (!page.line.isSignedIn || !book) {
						return;
					}
					say(`${does === "retitle" ? book : ""} ${title}`);
					const made = await server.alone(async () => {
						const id = await backend.run(async (ctx) => {
							const known = await ctx.db.get(book as Id<"books">);
							const now = Date.now();
							if (!known) {
								return null;
							}
							if (does === "retitle") {
								await ctx.db.patch(known._id, { title, updatedAt: now });
								return null;
							}
							return await ctx.db.insert("books", {
								ownerId: known.ownerId,
								title,
								sectionCount: countOf(0),
								contentHash: hashOf(0),
								createdAt: now,
								updatedAt: now,
							});
						});
						for (const line of server.lines) {
							await line.tell();
						}
						return id;
					});
					if (made) {
						await clock.pass(100 + b * 1000);
						await page.app.importBook(made, title);
						books[user].push(made);
						uploads.set(made, device);
					}
					break;
				}
				case "read": {
					// The reader saves nothing before it knows the last place.
					if (!reader || reader.place.effectiveProgress === undefined) {
						return;
					}
					const section = ++count;
					say(`${bookId} ${section}`);
					change(device, `place ${bookId}`, `${section}`, placeOf(page.shown));
					await reader.place.saveProgress({
						sectionIndex: indexIn(page.shown.edition, section),
						blockIndex: 1,
						blockOffset: 0.5,
						sectionFraction: 0.5,
					});
					break;
				}
				case "mark": {
					if (!reader?.marks.bookmarks) {
						return;
					}
					const section = ++count;
					const key = await reader.marks.createBookmark({
						sectionIndex: indexIn(page.shown.edition, section),
						blockIndex: 1,
						offset: 0,
					});
					if (key) {
						say(`${key} ${section}`);
						marks.set(key, { book: bookId, user, section });
					}
					break;
				}
				case "renameMark": {
					const mark = at(reader?.marks.bookmarks, a);
					if (!mark || !reader) {
						return;
					}
					const label = `label ${++count}`;
					say(`${mark.clientKey} ${label}`);
					change(device, `label ${mark.clientKey}`, label, mark.label);
					await reader.marks.renameBookmark(mark.clientKey, label);
					break;
				}
				case "deleteMark": {
					const mark = at(reader?.marks.bookmarks, a);
					if (!mark || !reader) {
						return;
					}
					say(mark.clientKey);
					deletedMarks.add(mark.clientKey);
					await reader.marks.deleteBookmark(mark.clientKey);
					await clock.pass(0);
					gone(device).add(mark.clientKey);
					break;
				}
				case "setLook": {
					if (!reader) {
						return;
					}
					const lineHeight = 1.4 + ++count / 10_000;
					say(`${lineHeight}`);
					change(
						device,
						`look ${user}`,
						`${lineHeight}`,
						`${reader.settings.lineHeight}`,
					);
					reader.settings.setLineHeight(lineHeight);
					break;
				}
				case "setStatus": {
					const book = bookOf(device, a);
					if (!library || !book) {
						return;
					}
					const status = STATUSES[Math.floor(b * STATUSES.length)];
					say(`${book} ${status}`);
					change(
						device,
						`status ${book}`,
						`${status}`,
						`${library.status.statusByBookId.get(book) ?? null}`,
					);
					await library.status.setStatus(book, status as never);
					break;
				}
				case "makeShelf": {
					if (!library?.shelves.collections) {
						return;
					}
					const name = `shelf ${++count}`;
					const key = await library.shelves.createCollection(name);
					say(`${key} ${name}`);
					shelves.set(key, user);
					change(device, `name ${key}`, name, undefined);
					break;
				}
				case "renameShelf":
				case "deleteShelf":
				case "addToShelf":
				case "takeFromShelf": {
					const shelf = at(library?.shelves.collections, a);
					if (!library || !shelf) {
						return;
					}
					const { clientKey: key } = shelf;
					if (does === "renameShelf") {
						const name = `shelf ${++count}`;
						say(`${key} ${name}`);
						change(device, `name ${key}`, name, shelf.name);
						await library.shelves.renameCollection(key, name);
					} else if (does === "deleteShelf") {
						say(key);
						deletedShelves.add(key);
						await library.shelves.deleteCollection(key);
						await clock.pass(0);
						gone(device).add(key);
					} else {
						const book = bookOf(device, b);
						const isIn = Boolean(
							library.shelves.membershipsByBook.get(book)?.has(key),
						);
						const adds = does === "addToShelf";
						if (!book || isIn === adds) {
							return;
						}
						say(`${key} ${book}`);
						change(device, `member ${key} ${book}`, `${adds}`, `${isIn}`);
						await (adds
							? library.shelves.addBooks(key, [book])
							: library.shelves.removeBooks(key, [book]));
					}
					break;
				}
				case "highlight": {
					if (!reader) {
						return;
					}
					const at = ++count;
					const text = wordsOf(at, 1);
					const key = await reader.highlights.addHighlight({
						bookId,
						sectionIndex: indexIn(page.shown.edition, at),
						fromBlock: 1,
						fromOffset: 0,
						toBlock: 1,
						toOffset: text.length,
						text,
						color: "amber",
						note: a < 0.5 ? `note ${at}` : undefined,
					});
					say(`${key} ${at}`);
					highlights.set(key, { book: bookId, at });
					change(
						device,
						`note ${key}`,
						a < 0.5 ? `note ${at}` : "undefined",
						undefined,
					);
					break;
				}
				case "noteHighlight":
				case "deleteHighlight": {
					const one = at(
						reader?.highlights.highlights?.filter(
							({ deletedAt }) => !deletedAt,
						),
						a,
					);
					if (!one || !reader) {
						return;
					}
					const { clientKey: key } = one;
					if (does === "deleteHighlight") {
						say(key);
						deletedHighlights.add(key);
						await reader.highlights.changeHighlight(key, "delete");
						await clock.pass(0);
						gone(device).add(key);
					} else {
						// Another color, and the note new or gone.
						const note = b < 0.8 ? `note ${++count}` : undefined;
						say(`${key} ${note}`);
						change(device, `note ${key}`, `${note}`, `${one.note}`);
						await reader.highlights.changeHighlight(key, {
							note,
							isNoteNew: true,
							color: b < 0.5 ? "rose" : "moss",
						});
					}
					break;
				}
				case "correct": {
					if (!reader) {
						return;
					}
					const replace = `word ${++count}`;
					const key = await reader.corrections.addRule({
						bookId,
						// Half of them for a series, which outlive their book.
						series: a < 0.5 ? "Saga" : undefined,
						find: "word",
						replace,
						isLine: false,
					});
					say(`${key} ${replace}`);
					corrections.set(key, { book: a < 0.5 ? "" : bookId, user });
					change(device, `correction ${key}`, replace, undefined);
					break;
				}
				case "changeCorrection":
				case "deleteCorrection": {
					const { rules, changeRule } = (library ?? reader)?.corrections ?? {};
					const rule = at(
						rules?.filter(({ deletedAt }) => !deletedAt),
						a,
					);
					if (!rule || !changeRule) {
						return;
					}
					const { clientKey: key } = rule;
					if (does === "deleteCorrection") {
						say(key);
						deletedCorrections.add(key);
						await changeRule(key, "delete");
						await clock.pass(0);
						gone(device).add(key);
					} else {
						const replace = `word ${++count}`;
						const next = {
							replace,
							isOff: b < 0.5 ? undefined : true,
							series: rule.series && (b < 0.3 ? "Saga" : "Other"),
						};
						say(`${key} ${JSON.stringify(next)}`);
						change(device, `correction ${key}`, replace, rule.replace);
						await changeRule(key, next);
					}
					break;
				}
				case "deleteBook": {
					const book = bookOf(device, a);
					// The button is there, but it does nothing without a connection.
					if (!library || !book || !page.line.isSignedIn || !device.isOnline) {
						return;
					}
					say(book);
					deletedBooks.add(book);
					void page.line
						.send("books:deleteBook", { bookId: book })
						.catch(() => {
							// Said to whoever wanted it. It is there still, or not.
							deletedBooks.delete(book);
						});
					break;
				}
			}
			if (
				!/^(read|mark|.*Mark|.*Shelf|set.*|.*[hH]ighlight|correct|.*Correction|deleteBook)$/.test(
					does,
				)
			) {
				say(bookId);
			}
			// The page takes a moment to show what was done. Or the next thing happens
			// before that.
			await (b < 0.15 ? clock.soon(a * 12) : clock.pass(a < 0.3 ? 0 : 5));
			if (problem) {
				throw problem;
			}
		};

		for (const device of devices) {
			open(device, null);
		}
		await clock.pass(3000);
		for (const step of plan.steps) {
			await act(step);
			if (problem) {
				throw problem;
			}
		}

		// ── In the end ─────────────────────────────────────────────────────────
		const unsentOn = async (device: Device) => {
			const entries = (await as[device.user].query(
				api.userBooks.listByUser,
				{},
			)) as { bookId: string; placeUpdatedAt: number }[];
			const here = await device.pages[0].app.stored();
			return [
				...here.progress.filter(
					(row) =>
						row.dirty &&
						// Unless another device was faster. The reader settles that.
						(entries.find(({ bookId }) => bookId === row.bookId)
							?.placeUpdatedAt ?? 0) <= row.syncedServerTime,
				),
				...here.bookmarks.filter((row) => row.dirty),
				...here.bookStatus.filter((row) => row.dirty),
				...here.collections.filter((row) => row.dirty),
				...here.collectionBooks.filter((row) => row.dirty),
				...here.settings.filter((row) => row.dirtyFields.length > 0),
				...here.textRules.filter((row) => row.dirty),
				...here.highlights.filter((row) => row.dirty),
			];
		};
		const checkSent = async () => {
			for (const device of devices.filter(({ pages }) => pages.length > 0)) {
				const [left] = await unsentOn(device);
				if (left) {
					throw new Broken(`${device.name} never sent ${JSON.stringify(left)}`);
				}
			}
			const before = server.done.size;
			await clock.pass(90_000);
			if (server.done.size !== before) {
				throw new Broken("changes are sent although nothing happens");
			}
		};
		log.push(`${stamp()}-- everything is connected, and stays open`);
		for (const device of devices) {
			device.setSilent(false);
			device.setOnline(true);
			device.connect();
			for (const page of device.pages) {
				device.setVisible(page, true);
				page.app.go({ user: device.user, page: null });
			}
		}
		await clock.pass(240_000);
		if (problem) {
			throw problem;
		}
		await checkSent();
		log.push(`${stamp()}-- everyone starts again, in the library`);
		for (const user of USERS) {
			for (const device of devices) {
				for (const page of [...device.pages]) {
					device.close(page);
				}
				device.user = user;
				device.setSilent(false);
				device.setOnline(true);
				open(device, null);
			}
			await clock.pass(180_000);
			if (problem) {
				throw problem;
			}
			await checkSent();
			// A delete can get lost with the page that asked for it.
			const listed = (await as[user].query(api.books.listByOwner, {})) as {
				_id: string;
				title: string;
			}[];
			const own = books[user].filter((id) =>
				listed.some(({ _id }) => _id === id),
			);
			for (const book of [...own, ...own]) {
				for (const device of devices) {
					device.pages[0].app.go({ user, page: book });
				}
				await clock.pass(20_000);
				if (problem) {
					throw problem;
				}
				const seen = devices.map((device) => {
					// Where it leads in the text that this device shows.
					const { reader, edition } = device.pages[0].shown;
					return {
						file: fileOf(edition),
						place: placeOf(device.pages[0].shown),
						look: `${reader?.settings.lineHeight}`,
						marks: (reader?.marks.bookmarks ?? [])
							.map(
								(mark) =>
									`${mark.clientKey} ${chapterAt(edition, mark.sectionIndex)} ${mark.label}`,
							)
							.sort(),
						highlights: (reader?.highlights.highlights ?? [])
							.filter(({ deletedAt }) => !deletedAt)
							.map(({ clientKey, color, note, text, ...mark }) => ({
								clientKey,
								chapter: chapterAt(edition, mark.sectionIndex),
								text,
								color,
								note: `${note}`,
							}))
							.sort((x, y) => (x.clientKey < y.clientKey ? -1 : 1)),
					};
				});
				alike(`book ${book}`, seen);
				if (seen[0].file !== (files.get(book) ?? 0)) {
					throw new Broken(`${book} has file ${seen[0].file} on the devices`);
				}
				checkLast(`place ${book}`, seen[0].place);
				checkLast(`look ${user}`, seen[0].look);
				for (const [key, one] of highlights) {
					const found = seen[0].highlights.find(
						({ clientKey }) => clientKey === key,
					);
					const should = one.book === book && !deletedHighlights.has(key);
					if (Boolean(found) !== should) {
						throw new Broken(
							`highlight ${key} is ${should ? "missing" : "there"} in ${book}`,
						);
					}
					if (found) {
						// Two that were written at the same time are one below the other.
						const notes = found.note.split("\n\n");
						const right = notes.some((note) => {
							try {
								checkLast(`note ${key}`, note);
								return true;
							} catch {
								return false;
							}
						});
						if (!right) {
							checkLast(`note ${key}`, found.note);
						}
						if (found.text !== wordsOf(one.at, 1)) {
							throw new Broken(`highlight ${key} has "${found.text}"`);
						}
						if (found.chapter !== one.at) {
							throw new Broken(`highlight ${key} leads to ${found.chapter}`);
						}
					}
				}
				const there = new Set(seen[0].marks.map((mark) => mark.split(" ")[0]));
				for (const [key, mark] of marks) {
					const should =
						mark.user === user && mark.book === book && !deletedMarks.has(key);
					if (there.has(key) !== should) {
						throw new Broken(
							`bookmark ${key} of book ${mark.book} is ${should ? "missing" : "there"} in book ${book}`,
						);
					}
				}
				for (const mark of seen[0].marks) {
					const [key, section, ...label] = mark.split(" ");
					checkLast(`label ${key}`, label.join(" "));
					if (Number(section) !== marks.get(key)?.section) {
						throw new Broken(`bookmark ${key} leads to ${section}`);
					}
				}
			}
			for (const device of devices) {
				device.pages[0].app.go({ user, page: null });
			}
			await clock.pass(20_000);
			const seen = devices.map((device) => {
				const { library } = device.pages[0].shown;
				return {
					status: own.map(
						(book) => `${library?.status.statusByBookId.get(book) ?? null}`,
					),
					shelves: (library?.shelves.collections ?? [])
						.map((shelf) => `${shelf.clientKey} ${shelf.name}`)
						.sort(),
					members: own.map((book) =>
						[...(library?.shelves.membershipsByBook.get(book) ?? [])].sort(),
					),
					corrections: (library?.corrections.rules ?? [])
						.filter(({ deletedAt }) => !deletedAt)
						.map(
							({ clientKey, replace, isOff, series, bookId }) =>
								`${clientKey} ${replace} | ${isOff} ${series} ${bookId}`,
						)
						.sort(),
				};
			});
			alike("library", seen);
			for (const [i, book] of own.entries()) {
				checkLast(`status ${book}`, seen[0].status[i]);
				for (const [key, owner] of shelves) {
					if (owner === user && !deletedShelves.has(key)) {
						checkLast(
							`member ${key} ${book}`,
							`${seen[0].members[i].includes(key)}`,
						);
					}
				}
			}
			const names = new Map(
				seen[0].shelves.map((shelf) => {
					const [key, ...name] = shelf.split(" ");
					return [key, name.join(" ")];
				}),
			);
			for (const [key, owner] of shelves) {
				const should = owner === user && !deletedShelves.has(key);
				if (names.has(key) !== should) {
					throw new Broken(`shelf ${key} is ${should ? "missing" : "there"}`);
				}
				if (should) {
					checkLast(`name ${key}`, names.get(key));
				}
			}
			const corrected = new Map(
				seen[0].corrections.map((rule) => {
					const [key, ...replace] = rule.split(" | ")[0].split(" ");
					return [key, replace.join(" ")];
				}),
			);
			for (const [key, { book, user: owner }] of corrections) {
				const should =
					owner === user &&
					!deletedCorrections.has(key) &&
					(!book || own.includes(book));
				// One for a series can come too late, after its book was deleted.
				const canMiss = !book && own.length < books[user].length;
				if (corrected.has(key) !== should && !(should && canMiss)) {
					throw new Broken(
						`correction ${key} is ${should ? "missing" : "there"}`,
					);
				}
				if (corrected.has(key)) {
					checkLast(`correction ${key}`, corrected.get(key));
				}
			}
			for (const [book, device] of uploads) {
				const isThere = (await device.pages[0].app.uploads()).includes(book);
				if (own.includes(book) && !isThere) {
					throw new Broken(`the only file of book ${book} is gone`);
				}
			}
			for (const device of devices) {
				for (const { bookId, title } of await device.pages[0].app.titles()) {
					const { title: wanted } =
						listed.find(({ _id }) => _id === bookId) ?? {};
					if (wanted !== undefined && title !== wanted) {
						throw new Broken(`${device.name} calls "${wanted}" "${title}"`);
					}
				}
			}
			// Nothing is left of a deleted book, and nothing of the other account.
			for (const device of devices) {
				const here = await device.pages[0].app.stored();
				for (const [table, rows] of Object.entries(here)) {
					for (const row of rows) {
						const book =
							typeof row === "string"
								? row
								: "bookId" in row
									? row.bookId
									: undefined;
						const isForSeries =
							typeof row !== "string" && "find" in row && row.series;
						if (book && !own.includes(book) && !isForSeries) {
							throw new Broken(`${device.name} has ${table} of book ${book}`);
						}
					}
				}
			}
		}
		if (problem) {
			throw problem;
		}
	} finally {
		for (const page of pages) {
			page.isClosed = true;
			page.line.close();
		}
		clock.end();
	}
};

const alike = (what: string, seen: object[]) => {
	const first = JSON.stringify(seen[0]);
	for (const [i, other] of seen.entries()) {
		if (JSON.stringify(other) !== first) {
			throw new Broken(
				`${what}: D0 shows ${first}\n   and D${i} ${JSON.stringify(other)}`,
			);
		}
	}
};

/** The same failure with as few steps as possible, or as can be found by then. */
export const shrink = async (plan: Plan, code: Script, ms = 30_000) => {
	const until = performance.now() + ms;
	const fails = async (steps: Step[]) => {
		try {
			await play({ ...plan, steps }, code);
			return false;
		} catch (error) {
			if (error instanceof Broken) {
				return true;
			}
			throw error;
		}
	};
	let { steps } = plan;
	for (let size = Math.ceil(steps.length / 2); size >= 1; ) {
		let isShorter = false;
		for (let at = 0; at < steps.length && performance.now() < until; ) {
			const fewer = [...steps.slice(0, at), ...steps.slice(at + size)];
			if (await fails(fewer)) {
				steps = fewer;
				isShorter = true;
			} else {
				at += size;
			}
		}
		if (size === 1 && !isShorter) {
			break;
		}
		size = size === 1 ? 1 : Math.ceil(size / 2);
	}
	return { ...plan, steps };
};
