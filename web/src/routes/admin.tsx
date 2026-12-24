import { createFileRoute } from "@tanstack/react-router";
import { AdminPage } from "../components/admin/AdminPage";
import { type AdminSearch, isAdminTab } from "../components/admin/shared";

export const Route = createFileRoute("/admin")({
	validateSearch: (search: Record<string, unknown>): AdminSearch => ({
		tab: isAdminTab(search.tab) ? search.tab : undefined,
		show: typeof search.show === "string" ? search.show : undefined,
		account: typeof search.account === "string" ? search.account : undefined,
		q: typeof search.q === "string" ? search.q : undefined,
		sort: typeof search.sort === "string" ? search.sort : undefined,
		reverse: search.reverse === true || undefined,
	}),
	component: Admin,
});

function Admin() {
	return <AdminPage search={Route.useSearch()} />;
}
