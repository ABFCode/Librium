// One stroked-line icon primitive. Feather-style 24×24 glyphs on a shared
// <svg> frame (currentColor, round caps) so size/stroke/aria stay consistent
// and adding a glyph is one map entry — cheaper than a dependency for the
// dozen icons this app uses.

export type IconName =
	| "close"
	| "chevron-left"
	| "chevron-right"
	| "arrow-left"
	| "arrow-right"
	| "menu"
	| "search"
	| "bookmark"
	| "text"
	| "sun"
	| "moon"
	| "check"
	| "dots-vertical"
	| "dots-horizontal"
	| "plus"
	| "folder"
	| "note"
	| "speaker"
	| "play"
	| "pause"
	| "previous"
	| "next"
	| "pencil"
	| "trash"
	| "external-link"
	| "user"
	| "chevron-down"
	| "books"
	| "book-open"
	| "minus-circle"
	| "download"
	| "grid"
	| "list";

const GLYPHS: Record<IconName, React.ReactNode> = {
	close: (
		<>
			<path d="M18 6L6 18" />
			<path d="M6 6l12 12" />
		</>
	),
	"chevron-left": <path d="M15 18l-6-6 6-6" />,
	"chevron-right": <path d="M9 6l6 6-6 6" />,
	"arrow-left": (
		<>
			<path d="M19 12H5" />
			<path d="M12 19l-7-7 7-7" />
		</>
	),
	"arrow-right": <path d="M5 12h14M13 6l6 6-6 6" />,
	menu: (
		<>
			<path d="M4 6h16" />
			<path d="M4 12h16" />
			<path d="M4 18h16" />
		</>
	),
	search: (
		<>
			<circle cx="11" cy="11" r="8" />
			<path d="m21 21-4.3-4.3" />
		</>
	),
	bookmark: <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />,
	// Aa
	text: (
		<>
			<path d="M2.5 18 8 5.5 13.5 18M4.6 13.5h6.8" />
			<circle cx="18" cy="14.7" r="3.3" />
			<path d="M21.3 11.2V18" />
		</>
	),
	sun: (
		<>
			<circle cx="12" cy="12" r="4" />
			<path d="M12 2v2" />
			<path d="M12 20v2" />
			<path d="M4.93 4.93l1.41 1.41" />
			<path d="M17.66 17.66l1.41 1.41" />
			<path d="M2 12h2" />
			<path d="M20 12h2" />
			<path d="M4.93 19.07l1.41-1.41" />
			<path d="M17.66 6.34l1.41-1.41" />
		</>
	),
	moon: <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />,
	check: <path d="M20 6L9 17l-5-5" />,
	"dots-vertical": (
		<>
			<circle cx="12" cy="5" r="1.5" />
			<circle cx="12" cy="12" r="1.5" />
			<circle cx="12" cy="19" r="1.5" />
		</>
	),
	"dots-horizontal": (
		<>
			<circle cx="5" cy="12" r="1.5" />
			<circle cx="12" cy="12" r="1.5" />
			<circle cx="19" cy="12" r="1.5" />
		</>
	),
	plus: (
		<>
			<path d="M12 5v14" />
			<path d="M5 12h14" />
		</>
	),
	folder: (
		<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
	),
	speaker: (
		<path d="M11 5 6.5 9H3v6h3.5L11 19zM15 9.2a4 4 0 0 1 0 5.6M17.8 6.5a8 8 0 0 1 0 11" />
	),
	play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" />,
	pause: <path d="M8 5v14M16 5v14" strokeWidth={3.4} />,
	previous: <path d="M18 5.5v13L8.5 12zM6 5.5v13" />,
	next: <path d="M6 5.5v13l9.5-6.5zM18 5.5v13" />,
	note: (
		<path d="M21 14a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2zM8.5 9h8M8.5 12.5h5" />
	),
	pencil: (
		<>
			<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
			<path d="m15 5 4 4" />
		</>
	),
	trash: (
		<>
			<path d="M3 6h18" />
			<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
			<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
		</>
	),
	user: (
		<>
			<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
			<circle cx="12" cy="7" r="4" />
		</>
	),
	"chevron-down": <path d="M6 9l6 6 6-6" />,
	books: <path d="M4 5h5v14H4zM10 5h4v14h-4zM16 6l4-1 2 13-4 1z" />,
	"book-open": (
		<path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14" />
	),
	"minus-circle": (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M8 12h8" />
		</>
	),
	download: <path d="M12 4v11m-5-4l5 5 5-5M5 20h14" />,
	grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
	list: <path d="M4 6h16M4 12h16M4 18h16" />,
	"external-link": (
		<>
			<path d="M15 3h6v6" />
			<path d="M10 14 21 3" />
			<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
		</>
	),
};

type IconProps = {
	name: IconName;
	size?: number;
	strokeWidth?: number;
	className?: string;
};

export function Icon({
	name,
	size = 16,
	strokeWidth = 2,
	className,
}: IconProps) {
	return (
		<svg
			aria-hidden="true"
			xmlns="http://www.w3.org/2000/svg"
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={strokeWidth}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
		>
			{GLYPHS[name]}
		</svg>
	);
}
