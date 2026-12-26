import type { QueryCtx } from "./_generated/server";

// Single source of truth for whether email/password registration is open.
// The admin page's switch (siteSettings) decides once it has been used. Before
// that: closed on deployed instances unless ALLOW_SIGNUP=true, always open on
// local/dev deployments.
// Destructive admin and seed functions are internal-only and do not depend on
// environment flags for access control.
//
// Enforced server-side in auth.ts (before every sign-up request) and mirrored
// to the UI via the public config.signupEnabled query so the sign-up form and
// links reflect it without a rebuild.
const deploymentName = process.env.CONVEX_DEPLOYMENT ?? "";
const convexUrl = process.env.CONVEX_URL ?? process.env.CONVEX_SITE_URL ?? "";
const isLocalDeployment =
	deploymentName.includes("local") || deploymentName.includes("anonymous");
const isLocalConvex =
	convexUrl.includes("127.0.0.1") || convexUrl.includes("localhost");

const signupsOpenByDefault =
	process.env.ALLOW_SIGNUP === "true" || isLocalDeployment || isLocalConvex;

export const readSignupsOpen = async (ctx: QueryCtx): Promise<boolean> => {
	const settings = await ctx.db.query("siteSettings").first();
	return settings?.signupsOpen ?? signupsOpenByDefault;
};

// True on real (cloud) deployments; false for local/dev. Used to enable auth
// rate limiting only where it matters, so local testing isn't throttled.
export const isDeployedInstance = !isLocalDeployment && !isLocalConvex;

/** The site owner's address. Unset means there is none. See adminPanel.ts. */
export const adminEmail = (): string | undefined =>
	process.env.ADMIN_EMAIL?.trim().toLowerCase() || undefined;
