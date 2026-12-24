/**
 * Stands in for text or rows on their way. Nothing shows at first, because
 * most waits are over before anyone would see them.
 */
export const Waiting = ({
	label,
	lines = 3,
	className = "",
}: {
	// Only read aloud.
	label: string;
	lines?: number;
	className?: string;
}) => (
	<div role="status" aria-label={label} className={`waiting ${className}`}>
		{Array.from({ length: lines }, (_, i) => (
			<span
				// biome-ignore lint/suspicious/noArrayIndexKey: identical lines
				key={i}
				style={{ width: `${[92, 78, 86, 64, 88][i % 5]}%` }}
			/>
		))}
	</div>
);
