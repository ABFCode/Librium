import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { readBlankLines } from "../lib/blankLines";
import { type BlockPayload, blockToText } from "../lib/blockText";
import { type Chapter, chapterAt } from "../lib/chapters";
import { getLocalBlocks } from "../lib/db";
import {
	holdLockScreen,
	holdScreen,
	nameLockScreen,
	releaseLockScreen,
} from "../lib/lockScreen";
import { Narrator, type Chapter as NarratorChapter } from "../lib/narrator";
import { clamp01, shareOf } from "../lib/readerAnchors";
import { languageOf, sayingsOf } from "../lib/sayings";
import type { Cleaner } from "../lib/textRules";

const PREFS_KEY = "librium:voice";
type Prefs = {
	rate: number;
	// The chosen voice of each language.
	voices: Record<string, string>;
};
const savedPrefs = (): Prefs => {
	try {
		const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
		return {
			rate: typeof saved.rate === "number" ? saved.rate : 1,
			voices: typeof saved.voices === "object" ? (saved.voices ?? {}) : {},
		};
	} catch {
		return { rate: 1, voices: {} };
	}
};

/** The voices of this device. They can arrive late. Empty: it can't speak. */
const useVoices = () => {
	const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
	useEffect(() => {
		const synth = window.speechSynthesis;
		if (!synth || !("SpeechSynthesisUtterance" in window)) {
			return;
		}
		const look = () => setVoices(synth.getVoices());
		look();
		synth.addEventListener?.("voiceschanged", look);
		return () => synth.removeEventListener?.("voiceschanged", look);
	}, []);
	return voices;
};
const speaks = (voice: SpeechSynthesisVoice, language: string) =>
	voice.lang.toLowerCase().split(/[-_]/)[0] === language;

const tagOf = (lang: string) => lang.toLowerCase().replace("_", "-");
/** The device's own first, then one with the accent of its language. */
const likes = (voice: SpeechSynthesisVoice) =>
	(voice.default ? 2 : 0) +
	(tagOf(voice.lang) === tagOf(navigator.language) ? 1 : 0);

/** The voices for a language, and the one to use. Or why there is none. */
const choose = (
	voices: SpeechSynthesisVoice[],
	{ voices: chosen }: Prefs,
	language: string,
) => {
	const own = voices
		.filter((voice) => speaks(voice, language))
		.sort((a, b) => likes(b) - likes(a));
	const voice =
		own.find((one) => one.voiceURI === chosen[language]) ??
		// Never an online one by itself: it sends the text of the book to its maker.
		own.find((one) => one.localService) ??
		null;
	const missing = voice
		? null
		: own.length > 0
			? "Pick a voice first. This browser only has online ones."
			: "This device has no voice for this language";
	return { own, voice, missing };
};

export type SpokenPlace = {
	sectionIndex: number;
	blockIndex: number;
	fraction: number;
	sectionFraction: number;
};
type SpokenChapter = NarratorChapter & {
	sectionIndex: number;
	// Of the whole section, to tell how far a place in it is.
	blocks: BlockPayload[];
	shown: number[];
};

type UseNarratorArgs = {
	bookId: string;
	bookTitle: string;
	// What the file says. See languageOf.
	bookLanguage?: string;
	chapters: Chapter[] | undefined;
	cleaner: Cleaner;
	/** Where the voice is, once for each paragraph. */
	onPlace: (place: SpokenPlace) => void;
};

export const useNarrator = (args: UseNarratorArgs) => {
	const { bookTitle, chapters, cleaner } = args;
	const voices = useVoices();
	const [prefs, setPrefs] = useState(savedPrefs);
	const latest = useRef({ ...args, voices, prefs });
	latest.current = { ...args, voices, prefs };
	const [narrator] = useState(
		() =>
			new Narrator<SpokenChapter>({
				load: async (from) => {
					const {
						bookId,
						bookLanguage,
						chapters = [],
						cleaner,
					} = latest.current;
					for (let index = from; index < chapters.length; index++) {
						const chapter = chapters[index];
						if (chapter.isEmpty) {
							continue;
						}
						const { orderIndex } = chapter;
						const own = await getLocalBlocks(bookId, orderIndex);
						if (!own) {
							throw new Error("No text");
						}
						const blocks = cleaner.blocks(own as BlockPayload[]);
						const text = blocks
							.slice(chapter.from, chapter.to)
							.map(blockToText)
							.join(" ");
						const language = languageOf(text.slice(0, 4000), bookLanguage);
						const sayings = sayingsOf({ ...chapter, blocks, language });
						if (sayings.length > 0) {
							const { blank } = readBlankLines(blocks);
							return {
								index,
								language,
								sayings,
								sectionIndex: orderIndex,
								blocks,
								shown: [...blocks.keys()].filter((i) => !blank.has(i)),
							};
						}
					}
					return null;
				},
				onPlace: ({
					chapter: { sectionIndex, blocks, shown },
					saying: { block, from },
				}) => {
					const { length } = blockToText(blocks[block]);
					const fraction = clamp01(from / (length || 1));
					latest.current.onPlace({
						sectionIndex,
						blockIndex: block,
						fraction,
						sectionFraction: shareOf(shown, block, fraction),
					});
				},
				voice: (language) => {
					const { voices, prefs } = latest.current;
					return { ...choose(voices, prefs, language), rate: prefs.rate };
				},
			}),
	);
	const state = useSyncExternalStore(narrator.listen, narrator.getState);
	const sleepAt = useSyncExternalStore(narrator.listen, narrator.getSleep);
	const { status, place } = state;
	const language = place?.chapter.language ?? "en";
	const { own, voice } = choose(voices, prefs, language);

	// Another correction, or the book was read again.
	const isFirst = useRef(true);
	// biome-ignore lint/correctness/useExhaustiveDependencies: when the words change
	useEffect(() => {
		if (isFirst.current) {
			isFirst.current = false;
			return;
		}
		const now = narrator.getState().place;
		if (now && chapters) {
			const { sectionIndex } = now.chapter;
			void narrator.renew(chapterAt(chapters, sectionIndex, now.saying.block));
		}
	}, [chapters, cleaner, narrator]);

	// Leaving the book ends it, also with the back button.
	useEffect(() => {
		const stop = () => narrator.stop();
		window.addEventListener("pagehide", stop);
		return () => {
			window.removeEventListener("pagehide", stop);
			stop();
			releaseLockScreen();
		};
	}, [narrator]);

	const isOn = status !== "off";
	const isSpeaking = status === "speaking" || status === "loading";
	const chapterTitle = place
		? (chapters?.[place.chapter.index]?.title ?? "")
		: "";
	useEffect(() => {
		if (!isOn) {
			releaseLockScreen();
			return;
		}
		holdLockScreen(
			{
				onPlay: () => narrator.resume(),
				onPause: () => narrator.pause(),
				onStep: (by) => narrator.step(by),
			},
			isSpeaking,
		);
	}, [isOn, isSpeaking, narrator]);
	useEffect(() => (isSpeaking ? holdScreen() : undefined), [isSpeaking]);
	useEffect(() => {
		if (isOn) {
			nameLockScreen(chapterTitle || bookTitle, bookTitle);
		}
	}, [isOn, chapterTitle, bookTitle]);

	/** Heard at once. */
	const change = (next: Partial<Prefs>) => {
		const all = { ...latest.current.prefs, ...next };
		latest.current.prefs = all;
		setPrefs(all);
		narrator.again();
		try {
			localStorage.setItem(PREFS_KEY, JSON.stringify(all));
		} catch {
			// Then it lasts until the page is closed.
		}
	};

	return {
		canSpeak: voices.length > 0,
		narrator,
		...state,
		isOn,
		isSpeaking,
		sleepAt,
		voices: own,
		voice,
		rate: prefs.rate,
		setRate: (rate: number) => change({ rate }),
		setVoice: (voiceURI: string) =>
			change({ voices: { ...prefs.voices, [language]: voiceURI } }),
	};
};
