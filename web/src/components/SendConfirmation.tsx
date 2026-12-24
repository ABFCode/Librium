import { useState } from "react";
import { authClient } from "../lib/auth-client";

/** A button that emails someone the link confirming their address. */
export const SendConfirmation = ({
	email,
	label = "Send the link again",
}: {
	email: string;
	label?: string;
}) => {
	const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">(
		"idle",
	);
	const send = async () => {
		setState("sending");
		const result = await authClient
			.sendVerificationEmail({ email })
			.catch(() => ({ error: true }));
		setState(result.error ? "failed" : "sent");
	};
	return (
		<div>
			<button
				type="button"
				className="btn btn-ghost text-xs"
				disabled={!email || state === "sending" || state === "sent"}
				onClick={() => void send()}
			>
				{state === "sent" ? "Link sent" : label}
			</button>
			<p className="mt-2 text-sm text-[var(--muted)]" role="status">
				{state === "sent"
					? "Check your inbox, and the spam folder if it isn't there in a minute."
					: null}
				{state === "failed" ? "That didn't send. Try again in a minute." : null}
			</p>
		</div>
	);
};
