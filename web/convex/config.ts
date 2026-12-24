import { internalQuery, query } from "./_generated/server";
import { readSignupsOpen } from "./authPolicy";

// Public, unauthenticated: lets the sign-in / landing UI reflect whether
// registration is currently open.
export const signupEnabled = query({
	args: {},
	handler: async (ctx) => readSignupsOpen(ctx),
});

// The server-side enforcement's read of the same switch (auth.ts).
export const signupsOpenInternal = internalQuery({
	args: {},
	handler: async (ctx): Promise<boolean> => readSignupsOpen(ctx),
});
