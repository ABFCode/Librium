import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { RequireAuth } from "../components/RequireAuth";

const navigate = vi.fn();
let authState = { isAuthenticated: false, isLoading: false };
const refetch = vi.fn();
let sessionState: { data: object | null; error: Error | null };

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigate,
}));

vi.mock("convex/react", () => ({
	useConvexAuth: () => authState,
}));

vi.mock("../lib/auth-client", () => ({
	authClient: { useSession: () => ({ ...sessionState, refetch }) },
}));

const WAS_AUTHENTICATED_KEY = "librium:wasAuthenticated";
const ACTIVE_USER_KEY = "librium:activeLocalUser";

describe("RequireAuth", () => {
	beforeEach(() => {
		navigate.mockReset();
		localStorage.removeItem(WAS_AUTHENTICATED_KEY);
		localStorage.removeItem(ACTIVE_USER_KEY);
		sessionState = { data: null, error: null };
		authState = { isAuthenticated: false, isLoading: false };
	});

	it("redirects when signed out", async () => {
		const screen = await render(
			<RequireAuth>
				<div>Secret</div>
			</RequireAuth>,
		);

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(navigate).toHaveBeenCalledWith({ to: "/sign-in" });
		expect(screen.container.textContent).not.toContain("Secret");
	});

	it("renders children when signed in", async () => {
		authState = { isAuthenticated: true, isLoading: false };
		const screen = await render(
			<RequireAuth>
				<div>Secret</div>
			</RequireAuth>,
		);

		expect(screen.container.textContent).toContain("Secret");
	});

	it("keeps an open page, with what was typed, while it signs in again", async () => {
		authState = { isAuthenticated: true, isLoading: false };
		const screen = await render(
			<RequireAuth>
				<input aria-label="Draft" />
			</RequireAuth>,
		);
		await screen.getByLabelText("Draft").fill("backup codes");
		for (const isLoading of [true, false]) {
			authState = { isAuthenticated: !isLoading, isLoading };
			await screen.rerender(
				<RequireAuth>
					<input aria-label="Draft" />
				</RequireAuth>,
			);
			await expect
				.element(screen.getByLabelText("Draft"))
				.toHaveValue("backup codes");
		}
		expect(navigate).not.toHaveBeenCalled();
	});

	// navigator.onLine is true throughout: this is Wi-Fi without internet.
	it.each([
		["the session check fails", { data: null, error: new Error("network") }],
		["the token request fails", { data: { user: {} }, error: null }],
	])("keeps a known account's content when %s", async (_name, state) => {
		localStorage.setItem(WAS_AUTHENTICATED_KEY, "true");
		sessionState = state;
		const screen = await render(
			<RequireAuth>
				<div>Secret</div>
			</RequireAuth>,
		);

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(screen.container.textContent).toContain("Secret");
		expect(navigate).not.toHaveBeenCalled();
		expect(localStorage.getItem(WAS_AUTHENTICATED_KEY)).toBe("true");
	});

	describe("while the sign-in is being checked", () => {
		const shown = async ({
			hasOwnCopy = true,
			wasAuthenticated = true,
			hasAccount = true,
		}) => {
			authState = { isAuthenticated: false, isLoading: true };
			if (wasAuthenticated) {
				localStorage.setItem(WAS_AUTHENTICATED_KEY, "true");
			}
			if (hasAccount) {
				localStorage.setItem(ACTIVE_USER_KEY, "user");
			}
			const screen = await render(
				<RequireAuth fallback={<div>Wait</div>} hasOwnCopy={hasOwnCopy}>
					<div>Secret</div>
				</RequireAuth>,
			);
			return screen.container.textContent;
		};

		it("shows at once what this device has", async () => {
			expect(await shown({})).toBe("Secret");
			expect(navigate).not.toHaveBeenCalled();
		});

		it.each([
			["nothing is on this device", { hasOwnCopy: false }],
			["nobody was signed in here", { wasAuthenticated: false }],
			["the account was signed out", { hasAccount: false }],
		])("waits when %s", async (_name, state) => {
			expect(await shown(state)).toBe("Wait");
		});
	});

	it("redirects a known account once the server confirms the sign-out", async () => {
		localStorage.setItem(WAS_AUTHENTICATED_KEY, "true");
		const screen = await render(
			<RequireAuth>
				<div>Secret</div>
			</RequireAuth>,
		);

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(navigate).toHaveBeenCalledWith({ to: "/sign-in" });
		expect(screen.container.textContent).not.toContain("Secret");
		expect(localStorage.getItem(WAS_AUTHENTICATED_KEY)).toBeNull();
	});

	it("still asks a device with no known account to sign in when the check fails", async () => {
		sessionState = { data: null, error: new Error("network") };
		const screen = await render(
			<RequireAuth>
				<div>Secret</div>
			</RequireAuth>,
		);

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(navigate).toHaveBeenCalledWith({ to: "/sign-in" });
		expect(screen.container.textContent).not.toContain("Secret");
	});
});
