import { Landscape } from "./Landscape";
import { LegalLinks } from "./LegalLinks";

/** Every page before the library: what Librium is, and a card to get in. */
export const GateScene = ({ children }: { children?: React.ReactNode }) => (
	<div className="scene is-full">
		<Landscape view="gate" />
		<div className="gate page-width">
			<div>
				<h1>Pick up the story where you left it</h1>
				<p>
					Librium keeps your EPUBs and your place in them, on your phone and
					your computer, with or without internet.
				</p>
			</div>
			{children ? (
				<div className="gate-card">
					<div className="surface">{children}</div>
					<LegalLinks />
				</div>
			) : null}
		</div>
	</div>
);
