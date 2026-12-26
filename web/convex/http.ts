import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { authComponent, createAuth } from "./auth";
import { polar } from "./billing";
import { preflight, receive } from "./deviceLog";
import { hasBounceReports, resend } from "./email";

const http = httpRouter();

authComponent.registerRoutes(http, createAuth, { cors: true });

// Polar webhooks (subscription lifecycle → component tables). Signature is
// verified against POLAR_WEBHOOK_SECRET inside the component; endpoint is
// {CONVEX_SITE_URL}/polar/events, configured in the Polar dashboard.
polar.registerRoutes(http, { path: "/polar/events" });

// Resend reports what became of each email (delivered, bounced, marked as
// spam). Signature checked against RESEND_WEBHOOK_SECRET inside the component.
http.route({
	path: "/resend-webhook",
	method: "POST",
	handler: httpAction(async (ctx, request) => {
		if (!hasBounceReports()) {
			return new Response(null, { status: 404 });
		}
		try {
			return await resend.handleResendEventWebhook(ctx, request);
		} catch (err) {
			if (err instanceof Error && err.name === "WebhookVerificationError") {
				return new Response(null, { status: 400 });
			}
			throw err;
		}
	}),
});

// Faults and speed on people's devices. See deviceLog.ts.
http.route({ path: "/device-log", method: "POST", handler: receive });
http.route({ path: "/device-log", method: "OPTIONS", handler: preflight });

export default http;
