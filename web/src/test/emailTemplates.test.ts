import { describe, expect, it } from "vitest";
import {
	inviteEmail,
	resetPasswordEmail,
	testEmail,
	verifyEmailEmail,
} from "../../convex/emailTemplates";

const URL = "https://auth.test/api/auth/reset-password/tok?a=1&callbackURL=x";

describe("auth emails", () => {
	it.each([
		["reset", resetPasswordEmail(URL)],
		["verify", verifyEmailEmail(URL)],
		["invite", inviteEmail(URL, "Sam")],
		["test", testEmail(URL)],
	])(
		"%s carries the link in both versions and loads nothing",
		(_name, mail) => {
			expect(mail.text).toContain(URL);
			expect(mail.html).toContain(`href="${URL.replaceAll("&", "&amp;")}"`);
			expect(mail.html).not.toMatch(/<img|<script|url\(|undefined/);
			expect(mail.text).not.toMatch(/undefined|<\w/);
		},
	);

	it("an invite greets by name, or not at all without one", () => {
		expect(inviteEmail(URL, "Sam").text).toContain("Hi Sam,");
		expect(inviteEmail(URL, "Sam").html).toContain("Hi Sam,");
		expect(inviteEmail(URL, "").text).not.toContain("Hi");
		expect(inviteEmail(URL, "").html).not.toContain("Hi ");
	});

	it("a name can't add markup to the email", () => {
		const { html } = inviteEmail(URL, '<a href="https://evil.test">x</a>');
		expect(html).not.toContain('<a href="https://evil.test"');
		expect(html).toContain("&lt;a href=&quot;https://evil.test&quot;&gt;");
	});
});
