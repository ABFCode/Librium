import { Link } from "@tanstack/react-router";

/**
 * On the front page, because California asks for a privacy link there, and
 * where invited people first arrive, who never see the sign-up form.
 */
export const LegalLinks = ({ className = "" }: { className?: string }) => (
	<p className={`text-xs text-[var(--muted-2)] ${className}`}>
		<Link className="hover:underline" to="/privacy">
			Privacy policy
		</Link>
		{" · "}
		<Link className="hover:underline" to="/terms">
			Terms
		</Link>
	</p>
);
