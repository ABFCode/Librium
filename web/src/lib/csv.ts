/**
 * A spreadsheet file. Cells that a spreadsheet would run as a formula are
 * defused with a quote, because names come from strangers.
 */
export const toCsv = (rows: (string | number)[][]): string =>
	rows
		.map((row) =>
			row
				.map((cell) => {
					const text =
						typeof cell === "string" && /^[=+\-@\t\r]/.test(cell)
							? `'${cell}`
							: String(cell);
					return `"${text.replaceAll('"', '""')}"`;
				})
				.join(","),
		)
		.join("\r\n");
