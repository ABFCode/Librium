import {
	convexClient,
	crossDomainClient,
} from "@convex-dev/better-auth/client/plugins";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { fetchRetryingToken } from "./tokenRetry";

export const authClient = createAuthClient({
	baseURL: import.meta.env.VITE_CONVEX_SITE_URL,
	fetchOptions: { customFetchImpl: fetchRetryingToken },
	plugins: [convexClient(), crossDomainClient(), twoFactorClient()],
});
