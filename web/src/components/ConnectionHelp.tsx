import type { Trouble } from "../lib/connection";

const WHAT: Record<Trouble, string> = {
	offline: "This device is offline.",
	signIn: "Librium's sign-in server doesn't answer. It is tried again.",
	socket:
		"The live connection to Librium doesn't open. An ad blocker, a VPN, private DNS or this network may be blocking it. Try another network, such as mobile data.",
	server:
		"Librium's server doesn't confirm that you're signed in. It is tried again.",
};

/** Why nothing arrives, and what someone can do about it. */
export const ConnectionHelp = ({ trouble }: { trouble: Trouble }) => (
	<>
		<p>{WHAT[trouble]}</p>
		<button
			type="button"
			className="btn btn-ghost mt-4 text-xs"
			onClick={() => window.location.reload()}
		>
			Try again
		</button>
	</>
);
