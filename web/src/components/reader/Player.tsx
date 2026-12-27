import { type CSSProperties, useEffect, useState } from "react";
import type { useNarrator } from "../../hooks/useNarrator";
import type { SleepAt } from "../../lib/narrator";
import { Icon } from "../Icon";

type PlayerProps = {
	listening: ReturnType<typeof useNarrator>;
	// The page was moved elsewhere while it is read.
	isAway: boolean;
	onShow: () => void;
	onStop: () => void;
	isOpen: boolean;
	setIsOpen: (isOpen: boolean) => void;
};

const SLEEPS: { label: string; minutes: number | "chapter" | null }[] = [
	{ label: "Off", minutes: null },
	{ label: "15 min", minutes: 15 },
	{ label: "30 min", minutes: 30 },
	{ label: "60 min", minutes: 60 },
	{ label: "Chapter", minutes: "chapter" },
];
const SLOWEST = 0.6;
const FASTEST = 2.4;

/** Reads "28 min", counted down now and then. */
const useMinutesLeft = (sleepAt: SleepAt) => {
	const [, setRound] = useState(0);
	const isTime = typeof sleepAt === "number";
	useEffect(() => {
		if (!isTime) {
			return;
		}
		const timer = window.setInterval(
			() => setRound((count) => count + 1),
			15_000,
		);
		return () => window.clearInterval(timer);
	}, [isTime]);
	return isTime
		? Math.max(1, Math.ceil((sleepAt - Date.now()) / 60_000))
		: null;
};

/** The buttons while a book is read aloud, and how it is read. */
export const Player = ({
	listening,
	isAway,
	onShow,
	onStop,
	isOpen,
	setIsOpen,
}: PlayerProps) => {
	const {
		narrator,
		status,
		problem,
		isSpeaking,
		sleepAt,
		rate,
		voices,
		voice,
	} = listening;
	const minutes = useMinutesLeft(sleepAt);
	return (
		<>
			<section className="reader-player" aria-label="Read aloud">
				{problem ? <p role="status">{problem}</p> : null}
				<div>
					<button
						type="button"
						className="reader-icon"
						aria-label="One sentence back"
						onClick={() => narrator.step(-1)}
					>
						<Icon name="previous" size={20} />
					</button>
					<button
						type="button"
						className="reader-play"
						aria-label={isSpeaking ? "Pause" : "Play"}
						disabled={status === "loading"}
						onClick={() => (isSpeaking ? narrator.pause() : narrator.resume())}
					>
						<Icon name={isSpeaking ? "pause" : "play"} size={22} />
					</button>
					<button
						type="button"
						className="reader-icon"
						aria-label="One sentence on"
						onClick={() => narrator.step(1)}
					>
						<Icon name="next" size={20} />
					</button>
					{isAway ? (
						<button
							type="button"
							className="reader-player-text"
							onClick={onShow}
						>
							Go there
						</button>
					) : null}
					<button
						type="button"
						className="reader-player-text"
						aria-label="Voice and speed"
						aria-expanded={isOpen}
						onClick={() => setIsOpen(!isOpen)}
					>
						{rate.toFixed(1)}×{minutes ? <small>{minutes} min</small> : null}
						{sleepAt === "chapter" ? <small>Chapter</small> : null}
					</button>
					<button
						type="button"
						className="reader-icon"
						aria-label="Stop reading aloud"
						onClick={onStop}
					>
						<Icon name="close" size={20} />
					</button>
				</div>
			</section>
			{isOpen ? (
				<>
					<div
						className="reader-shade"
						aria-hidden="true"
						onClick={() => setIsOpen(false)}
					/>
					<section
						className="reader-look is-corrections is-voice"
						aria-label="Voice and speed"
					>
						<div className="reader-look-head">
							Voice and speed
							<button
								type="button"
								className="reader-icon"
								aria-label="Close voice and speed"
								onClick={() => setIsOpen(false)}
							>
								<Icon name="close" size={20} />
							</button>
						</div>
						<div className="reader-size is-speed">
							<span>Speed</span>
							<input
								type="range"
								className="reader-range"
								aria-label="Speed"
								aria-valuetext={`${rate.toFixed(1)} times`}
								min={SLOWEST}
								max={FASTEST}
								step={0.1}
								value={rate}
								style={
									{
										"--done": `${((rate - SLOWEST) / (FASTEST - SLOWEST)) * 100}%`,
									} as CSSProperties
								}
								onChange={(event) =>
									listening.setRate(Number(event.target.value))
								}
							/>
							<b>{rate.toFixed(1)}×</b>
						</div>
						<div className="reader-correction">
							<label>
								Voice
								<select
									value={voice?.voiceURI ?? ""}
									disabled={voices.length === 0}
									onChange={(event) => listening.setVoice(event.target.value)}
								>
									{voices.length === 0 ? (
										<option value="">
											This device has none for this language
										</option>
									) : null}
									{voices.map((one) => (
										<option key={one.voiceURI} value={one.voiceURI}>
											{one.name}
											{one.localService ? "" : " (online)"}
										</option>
									))}
								</select>
							</label>
							{voice && !voice.localService ? (
								<p className="reader-correction-note">
									An online voice sends the text it reads to its maker.
								</p>
							) : null}
						</div>
						<div className="reader-sleep">
							<span>Stop by itself</span>
							<fieldset className="reader-choice" aria-label="Stop by itself">
								{SLEEPS.map(({ label, minutes: after }) => (
									<button
										type="button"
										key={label}
										aria-pressed={
											after === null
												? sleepAt === null
												: after === "chapter"
													? sleepAt === "chapter"
													: minutes !== null &&
														minutes <= after &&
														minutes > after - 15 - (after === 60 ? 15 : 0)
										}
										onClick={() =>
											narrator.setSleep(
												typeof after === "number"
													? Date.now() + after * 60_000
													: after,
											)
										}
									>
										{label}
									</button>
								))}
							</fieldset>
						</div>
					</section>
				</>
			) : null}
		</>
	);
};
