import betterAuthTest from "@convex-dev/better-auth/test";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.{js,ts}");

test("the other address answers like the usual one, and only to the same cookie", async () => {
	const t = convexTest(schema, modules);
	betterAuthTest.register(t);
	await t.run((ctx) =>
		ctx.db.insert("siteSettings", { signupsOpen: true, updatedAt: 1 }),
	);
	const email = "reader@test.local";
	const signedUp = await t.fetch("/api/auth/sign-up/email", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: "http://localhost:3000",
			"better-auth-cookie": "",
		},
		body: JSON.stringify({
			name: "Someone",
			email,
			password: "a-long-password-123",
		}),
	});
	const cookie =
		/[\w.-]*session_token=[^;]+/.exec(
			signedUp.headers.get("set-better-auth-cookie") ?? "",
		)?.[0] ?? "";
	expect(cookie).not.toBe("");
	const ask = (path: "/get-session" | "/convex/token", sent: string) =>
		t.action(api.authLine.ask, { path, cookie: sent });

	const session = await ask("/get-session", cookie);
	const usual = await t.fetch("/api/auth/get-session", {
		headers: {
			origin: "http://localhost:3000",
			"better-auth-cookie": cookie,
		},
	});
	expect(session.status).toBe(200);
	expect(JSON.parse(session.body)).toEqual(await usual.json());
	expect(JSON.parse(session.body).user.email).toBe(email);
	const token = await ask("/convex/token", cookie);
	expect(JSON.parse(token.body).token.split(".")).toHaveLength(3);

	for (const wrong of ["", `${cookie.slice(0, -6)}AAAAAA`]) {
		expect(JSON.parse((await ask("/get-session", wrong)).body)).toBeNull();
		expect((await ask("/convex/token", wrong)).status).toBe(401);
	}
	expect((await ask("/get-session", "x".repeat(9_000))).status).toBe(400);
});
