type AuthError = { code?: string; message?: string; status?: number };

/** What to tell someone when a code or password isn't accepted. */
export const twoStepError = (error: AuthError): string => {
	switch (error.code) {
		case "INVALID_CODE":
			return "That code isn't right. It changes every 30 seconds, so try the one showing now.";
		case "INVALID_BACKUP_CODE":
			return "That backup code isn't right, or it was used before.";
		case "INVALID_PASSWORD":
			return "That password isn't right.";
		case "ACCOUNT_TEMPORARILY_LOCKED":
			return "Too many wrong codes. Wait 15 minutes, then try again.";
		case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
		case "INVALID_TWO_FACTOR_COOKIE":
			return "That took too long or too many tries. Start again with your password.";
		default:
			return error.status === 429
				? "Too many tries. Wait a minute, then try again."
				: "Something went wrong. Try again.";
	}
};

/** Whether only starting over with the password can help. */
export const mustStartOver = (error: AuthError): boolean =>
	error.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" ||
	error.code === "INVALID_TWO_FACTOR_COOKIE";

/** The key inside an authenticator link, for typing in by hand. */
export const keyFromUri = (uri: string): string =>
	(new URL(uri).searchParams.get("secret") ?? "").replace(
		/(.{4})(?=.)/g,
		"$1 ",
	);

/** Without the settings every app assumes, so the picture has fewer squares. */
export const shortUri = (uri: string): string => {
	const short = new URL(uri);
	if (short.searchParams.get("digits") === "6") {
		short.searchParams.delete("digits");
	}
	if (short.searchParams.get("period") === "30") {
		short.searchParams.delete("period");
	}
	return short.toString();
};
