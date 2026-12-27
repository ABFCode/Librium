// The play and pause buttons of the lock screen and of headphones belong to whatever
// plays a sound, and a voice doesn't count as one. So one that can't be heard plays
// along.

type Buttons = {
	onPlay: () => void;
	onPause: () => void;
	onStep: (by: 1 | -1) => void;
};
let silence: HTMLAudioElement | null = null;
let buttons: Buttons | null = null;

const makeSilence = () => {
	const [rate, seconds] = [8000, 10];
	const size = rate * seconds * 2;
	const view = new DataView(new ArrayBuffer(44 + size));
	const write = (at: number, text: string) => {
		for (const [i, sign] of [...text].entries()) {
			view.setUint8(at + i, sign.charCodeAt(0));
		}
	};
	write(0, "RIFF");
	view.setUint32(4, 36 + size, true);
	write(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	write(36, "data");
	view.setUint32(40, size, true);
	// Firefox gives no buttons to a sound without any signal, and wants a stronger
	// one the first time after a phone was started. This one is still far below what
	// anyone hears so deep, or a phone's speaker can play.
	for (let i = 0; i < rate * seconds; i++) {
		const wave = Math.sin((2 * Math.PI * 20 * i) / rate);
		view.setInt16(44 + i * 2, Math.round(300 * wave), true);
	}
	const audio = new Audio(
		URL.createObjectURL(new Blob([view.buffer], { type: "audio/wav" })),
	);
	audio.loop = true;
	// Android stops it for a phone call and lets it go on afterwards, which nobody
	// tells the voice. Elsewhere a voice might be what stops it.
	if (navigator.userAgent.includes("Android")) {
		audio.addEventListener("pause", () => {
			if (audio === silence) {
				buttons?.onPause();
			}
		});
		audio.addEventListener("play", () => {
			if (audio === silence) {
				buttons?.onPlay();
			}
		});
	}
	return audio;
};

/** Has to be called by a tap or a click the first time, like any sound. */
export const holdLockScreen = (next: Buttons, isPlaying: boolean) => {
	const { onPlay, onPause, onStep } = next;
	buttons = next;
	try {
		silence ??= makeSilence();
		if (isPlaying) {
			void silence.play().catch(() => {
				// Not allowed here. The voice speaks all the same.
			});
		} else if (!silence.paused) {
			// One that a call stopped only goes on by itself if nobody else did.
			silence.pause();
		}
		const { mediaSession } = navigator;
		mediaSession.playbackState = isPlaying ? "playing" : "paused";
		mediaSession.setActionHandler("play", onPlay);
		mediaSession.setActionHandler("pause", onPause);
		mediaSession.setActionHandler("nexttrack", () => onStep(1));
		mediaSession.setActionHandler("previoustrack", () => onStep(-1));
	} catch {
		// A browser without it.
	}
};
export const nameLockScreen = (title: string, artist: string) => {
	try {
		navigator.mediaSession.metadata = new MediaMetadata({ title, artist });
	} catch {
		// See above.
	}
};
export const releaseLockScreen = () => {
	if (!silence) {
		return;
	}
	// Only paused, it would stay on the lock screen.
	silence.pause();
	URL.revokeObjectURL(silence.src);
	silence.removeAttribute("src");
	silence.load();
	silence = null;
	try {
		navigator.mediaSession.playbackState = "none";
		navigator.mediaSession.metadata = null;
		for (const action of [
			"play",
			"pause",
			"nexttrack",
			"previoustrack",
		] as const) {
			navigator.mediaSession.setActionHandler(action, null);
		}
	} catch {
		// See above.
	}
};

/** Firefox reads on with the screen off. Other browsers on a phone stop, so there
    it stays on for as long as it is read. */
export const holdScreen = () => {
	if (
		!navigator.wakeLock ||
		!matchMedia("(pointer: coarse)").matches ||
		navigator.userAgent.includes("Firefox/")
	) {
		return () => {};
	}
	// A browser lets go of it whenever the page is out of sight.
	let lock: Promise<WakeLockSentinel | null> | undefined;
	const hold = () => {
		if (document.visibilityState === "visible") {
			lock = navigator.wakeLock.request("screen").catch(() => null);
		}
	};
	hold();
	document.addEventListener("visibilitychange", hold);
	return () => {
		document.removeEventListener("visibilitychange", hold);
		void lock?.then((lock) => lock?.release());
	};
};
