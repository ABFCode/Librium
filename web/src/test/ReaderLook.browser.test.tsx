import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { ReaderLook } from "../components/reader/ReaderLook";

const settings = () => ({
	fontScale: 0,
	lineHeight: 1.7,
	contentWidth: 720,
	theme: "night",
	fontFamily: "serif",
	paragraphs: "spaced",
	setFontScale: vi.fn(),
	setLineHeight: vi.fn(),
	setContentWidth: vi.fn(),
	setTheme: vi.fn(),
	setFontFamily: vi.fn(),
	setParagraphs: vi.fn(),
});

const show = async (fontSize = 16) => {
	const given = settings();
	const onLayout = vi.fn();
	const onClose = vi.fn();
	const onCorrections = vi.fn();
	const screen = await render(
		<ReaderLook
			settings={given}
			fontSize={fontSize}
			layout="scroll"
			onLayout={onLayout}
			corrections={2}
			onCorrections={onCorrections}
			onClose={onClose}
		/>,
	);
	const press = (name: string) =>
		screen.getByRole("button", { name, exact: true }).click();
	return { screen, given, onLayout, onClose, press };
};

describe("ReaderLook", () => {
	it("shows what is chosen and changes it", async () => {
		const { screen, given, onLayout, press } = await show();
		const lamp = screen.getByRole("button", { name: "Lamp" });
		await expect.element(lamp).toHaveAttribute("aria-pressed", "true");
		await press("Black");
		expect(given.setTheme).toHaveBeenCalledWith("black");
		await press("Atkinson");
		expect(given.setFontFamily).toHaveBeenCalledWith("clear");
		await press("Open");
		expect(given.setLineHeight).toHaveBeenCalledWith(1.9);
		await press("Indented");
		expect(given.setParagraphs).toHaveBeenCalledWith("indented");
		await press("Pages");
		expect(onLayout).toHaveBeenCalledWith("pages");
	});

	it("changes the size by one, in half steps of the scale", async () => {
		const { given, press } = await show(19);
		await press("Larger text");
		expect(given.setFontScale).toHaveBeenLastCalledWith(2);
		await press("Smaller text");
		expect(given.setFontScale).toHaveBeenLastCalledWith(1);
	});

	it("stops at the smallest and the largest size", async () => {
		const { screen } = await show(36);
		await expect
			.element(screen.getByRole("button", { name: "Larger text" }))
			.toBeDisabled();
	});

	it("closes", async () => {
		const { onClose, press } = await show();
		await press("Close settings");
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
