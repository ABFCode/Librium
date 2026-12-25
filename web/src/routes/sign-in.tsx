import { createFileRoute } from "@tanstack/react-router";
import { GateScene } from "../components/GateScene";
import { SignInForm } from "../components/SignInForm";

export const Route = createFileRoute("/sign-in")({
	component: SignIn,
	staticData: { scene: true, gate: true },
});

function SignIn() {
	return (
		<GateScene>
			<SignInForm />
		</GateScene>
	);
}
