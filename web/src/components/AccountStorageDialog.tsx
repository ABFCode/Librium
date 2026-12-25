import { CheckoutLink, CustomerPortalLink } from "@convex-dev/polar/react";
import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { authClient } from "../lib/auth-client";
import { useLastAnswer } from "../lib/keep";
import { formatStorage } from "../lib/quotaErrors";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { SendConfirmation } from "./SendConfirmation";
import { TwoStepDialog } from "./TwoStepDialog";

type AccountStorageDialogProps = {
	onClose: () => void;
};

const formatPrice = (price: {
	amountCents: number;
	currency: string;
	interval: string | null;
}): string => {
	const amount = new Intl.NumberFormat(undefined, {
		style: "currency",
		currency: price.currency.toUpperCase(),
		minimumFractionDigits: price.amountCents % 100 === 0 ? 0 : 2,
	}).format(price.amountCents / 100);
	return price.interval ? `${amount}/${price.interval}` : amount;
};

// Cloud storage + supporter panel, from the menu behind your initial. Reads are live Convex queries, so a checkout completing in
// another tab flips the plan here without a reload.
export const AccountStorageDialog = ({
	onClose,
}: AccountStorageDialogProps) => {
	const storage = useLastAnswer("storage", useQuery(api.quota.getStorage));
	const billing = useLastAnswer("billing", useQuery(api.billing.getConfig));
	const user = authClient.useSession().data?.user;
	const [isTwoStepOpen, setIsTwoStepOpen] = useState(false);

	const isSupporter = storage?.plan === "supporter";
	const used = storage?.usedBytes ?? null;
	// The bar always compares against the CURRENT plan's allowance — even
	// before enforcement is on, that's the honest "how much room do I have"
	// number.
	const allowance =
		storage == null
			? null
			: (storage.limitBytes ??
				(isSupporter ? storage.supporterLimitBytes : storage.freeLimitBytes));
	const fraction =
		used !== null && allowance !== null && allowance > 0
			? Math.min(1, used / allowance)
			: null;
	const checkoutReady = Boolean(
		billing?.configured && billing?.supporterProductId,
	);
	const priceLabel = billing?.price ? formatPrice(billing.price) : null;

	const planCard = (
		plan: "free" | "supporter",
		limitBytes: number | null | undefined,
	) => {
		const current = (plan === "supporter") === isSupporter;
		return (
			<div
				className={`flex-1 rounded-[var(--radius-md)] border px-4 py-3 ${
					current
						? "border-[var(--accent)]"
						: "border-[var(--outline)] opacity-80"
				}`}
			>
				<div className="flex items-baseline justify-between">
					<span className="text-sm font-semibold">
						{plan === "supporter" ? "Supporter" : "Free"}
					</span>
					{current ? (
						<span className="text-[10px] uppercase tracking-wide text-[var(--accent)]">
							Your plan
						</span>
					) : null}
				</div>
				<div className="mt-1 text-lg">
					{limitBytes != null ? formatStorage(limitBytes) : "—"}
					<span className="text-xs text-[var(--muted-2)]"> cloud storage</span>
				</div>
				<div className="mt-1 text-xs text-[var(--muted-2)]">
					{plan === "supporter"
						? storage?.isFreeSupporter
							? "Given to you for free"
							: (priceLabel ?? "Yearly subscription")
						: "No cost, no time limit"}
				</div>
			</div>
		);
	};

	// In place of this dialog, not on top of it.
	if (isTwoStepOpen) {
		return (
			<TwoStepDialog
				isOn={Boolean(user?.twoFactorEnabled)}
				onClose={() => setIsTwoStepOpen(false)}
			/>
		);
	}

	return (
		<Modal
			label="Account and storage"
			onClose={onClose}
			panelClassName="surface w-full max-w-lg p-6"
		>
			<div className="flex items-start justify-between">
				<div>
					<h2 className="text-xl">Account & storage</h2>
					<p className="mt-1 text-sm text-[var(--muted-2)]">
						Cloud storage backs up your books and syncs them between devices.
						Books already on a device always stay readable, and you can export
						your EPUBs at any time.
					</p>
				</div>
				<button type="button" className="icon-btn shrink-0" onClick={onClose}>
					<span className="sr-only">Close</span>
					<Icon name="close" />
				</button>
			</div>

			<div className="mt-5">
				<div className="flex items-baseline justify-between text-sm">
					<span className="text-[var(--muted)]">Your cloud library</span>
					<span>
						{used === null || allowance === null
							? "…"
							: `${formatStorage(used)} of ${formatStorage(allowance)}`}
					</span>
				</div>
				<div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-[var(--surface-2)]">
					<div
						className="h-full rounded bg-[var(--accent)]"
						style={{ width: `${Math.round((fraction ?? 0) * 100)}%` }}
					/>
				</div>
				{storage && !storage.enforced ? (
					<p className="mt-1.5 text-xs text-[var(--muted-2)]">
						Storage limits aren't enforced yet. This shows what your plan
						includes.
					</p>
				) : null}
			</div>

			<div className="mt-5 flex flex-col gap-3 sm:flex-row">
				{planCard("free", storage?.freeLimitBytes)}
				{planCard("supporter", storage?.supporterLimitBytes)}
			</div>

			<div className="mt-4">
				{storage?.isFreeSupporter ? (
					<p className="text-xs text-[var(--muted-2)]">
						Your Supporter plan was given to you for free. There's nothing to
						pay or renew.
					</p>
				) : isSupporter ? (
					<>
						<CustomerPortalLink
							polarApi={{
								generateCustomerPortalUrl:
									api.billing.generateCustomerPortalUrl,
							}}
							className="btn btn-ghost h-9 text-xs"
						>
							Manage subscription
						</CustomerPortalLink>
						<p className="mt-2 text-xs text-[var(--muted-2)]">
							Billing and cancellation are handled by Polar. Cancelling doesn't
							remove your books.
						</p>
					</>
				) : checkoutReady && user && !user.emailVerified ? (
					<>
						<p className="mb-3 text-sm text-[var(--muted)]">
							Confirm your email address to become a supporter. We'll send a
							link to <span className="break-all">{user.email}</span>.
						</p>
						<SendConfirmation email={user.email} label="Send the link" />
					</>
				) : checkoutReady && billing?.supporterProductId ? (
					<>
						<CheckoutLink
							polarApi={api.billing}
							productIds={[billing.supporterProductId]}
							embed={false}
							className="btn btn-primary h-9 text-xs"
						>
							{priceLabel
								? `Become a supporter · ${priceLabel}`
								: "Become a supporter"}
						</CheckoutLink>
						<p className="mt-2 text-xs text-[var(--muted-2)]">
							Checkout and receipts are handled by Polar. Cancel anytime.
						</p>
					</>
				) : (
					<p className="text-xs text-[var(--muted-2)]">
						Supporter subscriptions aren't available yet.
					</p>
				)}
			</div>

			<div className="mt-5 flex items-center justify-between gap-4 border-t border-[var(--outline)] pt-4">
				<div>
					<div className="text-sm">
						Two-step sign-in is {user?.twoFactorEnabled ? "on" : "off"}
					</div>
					<p className="mt-0.5 text-xs text-[var(--muted-2)]">
						{user?.twoFactorEnabled
							? "Signing in takes your password and a code from your phone."
							: "Protect your account with a code from your phone."}
					</p>
				</div>
				<button
					type="button"
					className="btn btn-ghost shrink-0 text-xs"
					disabled={!user}
					onClick={() => setIsTwoStepOpen(true)}
				>
					{user?.twoFactorEnabled ? "Manage" : "Set up"}
				</button>
			</div>

			<div className="mt-5 flex gap-3 border-t border-[var(--outline)] pt-3 text-xs text-[var(--muted-2)]">
				<a className="hover:underline" href="/terms">
					Terms
				</a>
				<a className="hover:underline" href="/privacy">
					Privacy
				</a>
			</div>
		</Modal>
	);
};
