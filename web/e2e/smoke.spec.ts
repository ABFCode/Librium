import { expect, test } from "@playwright/test";

test("sign-in page loads", async ({ page }) => {
	await page.goto("/sign-in");
	await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
	const form = page.locator("form");
	await expect(form.getByPlaceholder("Email")).toHaveAttribute(
		"autocomplete",
		"email",
	);
	await expect(form.getByPlaceholder("Password")).toHaveAttribute(
		"autocomplete",
		"current-password",
	);
	await expect(form.getByRole("button", { name: "Sign in" })).toHaveAttribute(
		"type",
		"submit",
	);
});

test("sign-up page loads", async ({ page }) => {
	await page.goto("/sign-up");
	await expect(
		page.getByRole("heading", { name: "Create an account" }),
	).toBeVisible();
	const form = page.locator("form");
	await expect(form.getByPlaceholder("Name")).toHaveAttribute(
		"autocomplete",
		"name",
	);
	await expect(form.getByPlaceholder("Email")).toHaveAttribute(
		"autocomplete",
		"email",
	);
	await expect(form.getByPlaceholder("Password")).toHaveAttribute(
		"autocomplete",
		"new-password",
	);
	await expect(
		form.getByRole("button", { name: "Create account" }),
	).toHaveAttribute("type", "submit");
});

test("the front page links the privacy policy, which covers what it must", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("link", { name: "Privacy policy" }).click();
	for (const heading of ["What is kept", "Why", "Who else handles it"]) {
		await expect(page.getByRole("heading", { name: heading })).toBeVisible();
	}
	await expect(page.getByText(/data protection authority/)).toBeVisible();
});
