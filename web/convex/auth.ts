import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex, crossDomain } from "@convex-dev/better-auth/plugins";
import { requireActionCtx } from "@convex-dev/better-auth/utils";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config";
import { SUSPENDED_MESSAGE } from "./authHelpers";
import { isDeployedInstance } from "./authPolicy";
import { sendAuthEmail } from "./email";
import {
	inviteEmail,
	resetPasswordEmail,
	verifyEmailEmail,
} from "./emailTemplates";

// Public frontend origin (cross-domain trust) and auth HTTP origin (callback /
// token URL) are different. Convex supplies CONVEX_SITE_URL in deployments;
// VITE_* fallbacks keep the local backend aligned with .env.local. Passing an
// explicit auth base also prevents Better Auth from deriving it independently
// on every request (and warning for every token/JWKS call).
export const siteUrl =
	process.env.SITE_URL ?? process.env.VITE_SITE_URL ?? "http://localhost:3000";
const authBaseUrl =
	process.env.BETTER_AUTH_URL ??
	process.env.CONVEX_SITE_URL ??
	process.env.VITE_CONVEX_SITE_URL;

export const authComponent = createClient<DataModel>(components.betterAuth);

// Better Auth's own link opens the backend's address first, which looks foreign
// in an email. The page takes the token directly.
const passwordLink = (token: string): string =>
	`${siteUrl}/reset-password?token=${encodeURIComponent(token)}`;

const INVITE_LINK_SECONDS = 7 * 24 * 60 * 60;

// `invite` is only for adminPanel.ts: the same password link, worded as an
// invitation and valid for a week instead of an hour.
export const createAuth = (
	ctx: GenericCtx<DataModel>,
	{ invite }: { invite?: { name: string } } = {},
) => {
	return betterAuth({
		...(authBaseUrl ? { baseURL: authBaseUrl } : {}),
		trustedOrigins: [
			siteUrl,
			// Production-offline Playwright serves the built PWA here. Never add
			// test origins to a deployed instance's trust surface.
			...(!isDeployedInstance ? ["http://localhost:4173"] : []),
		],
		database: authComponent.adapter(ctx),
		emailAndPassword: {
			enabled: true,
			// Flip with REQUIRE_EMAIL_VERIFICATION=true before opening public
			// signups. Off by default so existing (pre-verification) accounts
			// never lock out and local/e2e flows need no mailbox.
			requireEmailVerification:
				process.env.REQUIRE_EMAIL_VERIFICATION === "true",
			...(invite ? { resetPasswordTokenExpiresIn: INVITE_LINK_SECONDS } : {}),
			sendResetPassword: async ({ user, token }) => {
				const url = passwordLink(token);
				await sendAuthEmail(requireActionCtx(ctx), {
					userId: user.id,
					kind: invite ? "invite" : "reset",
					to: user.email,
					...(invite ? inviteEmail(url, invite.name) : resetPasswordEmail(url)),
				});
			},
		},
		emailVerification: {
			sendVerificationEmail: async ({ user, url }) => {
				await sendAuthEmail(requireActionCtx(ctx), {
					userId: user.id,
					kind: "verify",
					to: user.email,
					...verifyEmailEmail(url),
				});
			},
		},
		// Throttle auth endpoints on deployed instances. `storage: "database"`
		// persists counters in the component's rateLimit table (serverless-safe;
		// in-memory counters don't survive across Convex invocations). Disabled
		// locally so dev/tests aren't throttled. If Convex can't surface a client
		// IP, Better Auth falls back to a shared per-path bucket — still throttles
		// brute force, just coarser; sign-in max is kept loose to avoid lockout.
		rateLimit: {
			enabled: isDeployedInstance,
			storage: "database",
			window: 60,
			max: 100,
			customRules: {
				"/sign-in/email": { window: 60, max: 20 },
				// Each request emails someone. Tight cap so the endpoint can't be
				// used to flood a victim's inbox (or burn the Resend quota).
				"/request-password-reset": { window: 60, max: 5 },
			},
		},
		databaseHooks: {
			session: {
				create: {
					// Every way in starts a session, so this is the one place to check.
					// It runs after the password matched, so it tells strangers nothing.
					before: async (session) => {
						const isSuspended: boolean = await requireActionCtx(ctx).runQuery(
							internal.authHelpers.isSuspendedInternal,
							{ externalId: session.userId },
						);
						if (isSuspended) {
							throw new APIError("FORBIDDEN", { message: SUSPENDED_MESSAGE });
						}
					},
				},
			},
		},
		hooks: {
			// `disableSignUp` can only be fixed at startup; the switch lives in the
			// database, so it is read on each sign-up. Same error the option gives.
			before: createAuthMiddleware(async (request) => {
				if (request.path !== "/sign-up/email") {
					return;
				}
				const open: boolean = await requireActionCtx(ctx).runQuery(
					internal.config.signupsOpenInternal,
				);
				if (!open) {
					throw new APIError("BAD_REQUEST", {
						code: "EMAIL_PASSWORD_SIGN_UP_DISABLED",
						message: "Email and password sign up is not enabled",
					});
				}
			}),
		},
		plugins: [crossDomain({ siteUrl }), convex({ authConfig })],
	});
};
