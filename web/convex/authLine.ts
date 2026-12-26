import { v } from "convex/values";
import { action } from "./_generated/server";
import { authBaseUrl, createAuth, siteUrl } from "./auth";

const MOST_COOKIE = 8_000;

/**
 * The two questions every page begins with, by the address of Convex itself
 * instead of the one for sign-in. For when the browser's line to that one is dead,
 * see src/lib/tokenRetry.ts. The answer is the same, and needs the same cookie.
 */
export const ask = action({
	args: {
		path: v.union(v.literal("/get-session"), v.literal("/convex/token")),
		cookie: v.string(),
	},
	returns: v.object({
		status: v.number(),
		body: v.string(),
		setCookie: v.union(v.string(), v.null()),
	}),
	handler: async (ctx, { path, cookie }) => {
		if (cookie.length > MOST_COOKIE) {
			return { status: 400, body: "null", setCookie: null };
		}
		const response = await createAuth(ctx).handler(
			new Request(`${authBaseUrl ?? siteUrl}/api/auth${path}`, {
				headers: { "better-auth-cookie": cookie, origin: siteUrl },
			}),
		);
		return {
			status: response.status,
			body: await response.text(),
			setCookie: response.headers.get("set-better-auth-cookie"),
		};
	},
});
