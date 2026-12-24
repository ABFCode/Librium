import { mutation } from "./_generated/server";
import { requireViewerUserId } from "./authHelpers";

/** Makes the app's own row for a new account, or refreshes its name. */
export const ensureViewer = mutation({
	args: {},
	handler: async (ctx) => await requireViewerUserId(ctx),
});
