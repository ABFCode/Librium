import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useConvexAuth } from "convex/react";
import { useEffect } from "react";
import { GateScene } from "../components/GateScene";
import { SignInForm } from "../components/SignInForm";

export const Route = createFileRoute("/")({
	component: FrontPage,
	staticData: { scene: true, gate: true },
});

function FrontPage() {
	const navigate = useNavigate();
	const { isAuthenticated, isLoading } = useConvexAuth();

	useEffect(() => {
		if (!isLoading && isAuthenticated) {
			navigate({ to: "/library" });
		}
	}, [isAuthenticated, isLoading, navigate]);

	return (
		<GateScene>
			{isLoading || isAuthenticated ? null : <SignInForm />}
		</GateScene>
	);
}
