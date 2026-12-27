import type { CSSProperties } from "react";
import type { useUserSettings } from "../../hooks/useUserSettings";
import { Icon } from "../Icon";

export type ReaderLayout = "scroll" | "pages";

const PAGES = [
	{ value: "paper", label: "Paper" },
	{ value: "sepia", label: "Sepia" },
	{ value: "night", label: "Lamp" },
	{ value: "black", label: "Black" },
];
const FACES = [
	{ value: "serif", label: "Literata", font: "var(--font-display)" },
	{ value: "sans", label: "Hanken", font: "var(--font-body)" },
	{ value: "clear", label: "Atkinson", font: "var(--font-clear)" },
];
const SMALLEST = 12;
const LARGEST = 36;

type ChoiceProps<T> = {
	label: string;
	options: { value: T; label: string; font?: string }[];
	value: T;
	onChange: (value: T) => void;
};

const Choice = <T extends string | number>({
	label,
	options,
	value,
	onChange,
}: ChoiceProps<T>) => (
	<fieldset className="reader-choice" aria-label={label}>
		{options.map((option) => (
			<button
				type="button"
				key={option.value}
				aria-pressed={option.value === value}
				style={{ fontFamily: option.font }}
				onClick={() => onChange(option.value)}
			>
				{option.label}
			</button>
		))}
	</fieldset>
);

type ReaderLookProps = {
	settings: ReturnType<typeof useUserSettings>;
	fontSize: number;
	layout: ReaderLayout;
	onLayout: (layout: ReaderLayout) => void;
	// How many there are for this book.
	corrections: number;
	onCorrections: () => void;
	onClose: () => void;
};

/** How the page looks. The text stays in view, to see what a change does. */
export const ReaderLook = ({
	settings,
	fontSize,
	layout,
	onLayout,
	corrections,
	onCorrections,
	onClose,
}: ReaderLookProps) => {
	const setSize = (size: number) =>
		// The size is 16 and twice the scale.
		settings.setFontScale(
			(Math.min(Math.max(size, SMALLEST), LARGEST) - 16) / 2,
		);
	return (
		<>
			<div className="reader-shade" aria-hidden="true" onClick={onClose} />
			<section className="reader-look" aria-label="Text and page">
				<div className="reader-look-head">
					Text and page
					<button
						type="button"
						className="reader-icon"
						aria-label="Close settings"
						onClick={onClose}
					>
						<Icon name="close" size={20} />
					</button>
				</div>
				<fieldset className="reader-swatches" aria-label="Page">
					{PAGES.map((page) => (
						<button
							type="button"
							key={page.value}
							aria-pressed={settings.theme === page.value}
							onClick={() => settings.setTheme(page.value)}
						>
							<i data-theme={page.value} aria-hidden="true">
								Aa
							</i>
							{page.label}
						</button>
					))}
				</fieldset>
				<div className="reader-size">
					<button
						type="button"
						aria-label="Smaller text"
						disabled={fontSize <= SMALLEST}
						onClick={() => setSize(fontSize - 1)}
					>
						A
					</button>
					<input
						type="range"
						className="reader-range"
						aria-label="Text size"
						min={SMALLEST}
						max={LARGEST}
						value={fontSize}
						style={
							{
								"--done": `${((fontSize - SMALLEST) / (LARGEST - SMALLEST)) * 100}%`,
							} as CSSProperties
						}
						onChange={(event) => setSize(Number(event.target.value))}
					/>
					<button
						type="button"
						aria-label="Larger text"
						disabled={fontSize >= LARGEST}
						onClick={() => setSize(fontSize + 1)}
					>
						A
					</button>
				</div>
				<Choice
					label="Typeface"
					options={FACES}
					value={settings.fontFamily}
					onChange={settings.setFontFamily}
				/>
				<Choice
					label="Scroll or turn pages"
					options={[
						{ value: "scroll", label: "Scroll" },
						{ value: "pages", label: "Pages" },
					]}
					value={layout}
					onChange={onLayout}
				/>
				<div className="reader-look-rows">
					<span>Lines</span>
					<Choice
						label="Space between lines"
						options={[
							{ value: 1.5, label: "Close" },
							{ value: 1.7, label: "Normal" },
							{ value: 1.9, label: "Open" },
						]}
						value={settings.lineHeight}
						onChange={settings.setLineHeight}
					/>
					<span className="is-wide-only">Width</span>
					<div className="is-wide-only">
						<Choice
							label="Width of the text"
							options={[
								{ value: 560, label: "Narrow" },
								{ value: 720, label: "Normal" },
								{ value: 880, label: "Wide" },
							]}
							value={settings.contentWidth}
							onChange={settings.setContentWidth}
						/>
					</div>
					<span>Paragraphs</span>
					<Choice
						label="Paragraphs"
						options={[
							{ value: "spaced", label: "Spaced" },
							{ value: "indented", label: "Indented" },
						]}
						value={settings.paragraphs}
						onChange={settings.setParagraphs}
					/>
				</div>
				<button
					type="button"
					className="reader-look-more"
					onClick={onCorrections}
				>
					Corrections to the text
					<small>{corrections || ""}</small>
					<Icon name="chevron-right" size={18} />
				</button>
			</section>
		</>
	);
};
