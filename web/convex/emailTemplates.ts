// The auth emails. One message, one button, plain sentences, no images: that
// keeps them out of spam folders. Colours are the app's paper theme. Styles
// are inline and the layout is a table because mail apps support little else.

type Message = {
	subject: string;
	greeting?: string;
	intro: string;
	button: string;
	url: string;
	footer: string;
};

const escapeHtml = (text: string): string =>
	text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");

const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "'Segoe UI', Helvetica, Arial, sans-serif";

const render = (message: Message) => {
	const { subject, greeting, intro, button, url, footer } = message;
	const href = escapeHtml(url);
	const paragraph = (text: string) =>
		`<p style="margin:0 0 16px;font:16px/1.6 ${SANS};color:#201a14">${escapeHtml(text)}</p>`;
	return {
		subject,
		text: [greeting, intro, `${button}:\n${url}`, footer]
			.filter(Boolean)
			.join("\n\n"),
		html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f0e8">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f0e8">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px">
<tr><td style="padding:0 4px 16px;font:600 22px/1.2 ${SERIF};color:#201a14">Librium</td></tr>
<tr><td style="padding:32px;background:#fffdf9;border:1px solid #ddd6c9;border-radius:16px">
<h1 style="margin:0 0 16px;font:600 24px/1.3 ${SERIF};color:#201a14">${escapeHtml(subject)}</h1>
${greeting ? paragraph(greeting) : ""}
${paragraph(intro)}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0">
<tr><td style="background:#80592a;border-radius:12px">
<a href="${href}" style="display:inline-block;padding:12px 22px;font:600 16px/1.2 ${SANS};color:#ffffff;text-decoration:none">${escapeHtml(button)}</a>
</td></tr>
</table>
<p style="margin:0;font:14px/1.6 ${SANS};color:#706357">${escapeHtml(footer)}</p>
</td></tr>
<tr><td style="padding:16px 4px 0;font:12px/1.6 ${SANS};color:#706357">If the button doesn't work, open this link:<br><a href="${href}" style="color:#706357;word-break:break-all">${href}</a></td></tr>
</table>
</td></tr>
</table>
</body>
</html>`,
	};
};

export const resetPasswordEmail = (url: string) =>
	render({
		subject: "Reset your Librium password",
		intro:
			"Someone asked to reset the password for this Librium account. If that was you, choose a new one here.",
		button: "Choose a new password",
		url,
		footer:
			"The link works for an hour. If it wasn't you, ignore this email. Nothing changes until the link is used.",
	});

export const verifyEmailEmail = (url: string) =>
	render({
		subject: "Confirm your Librium email",
		intro: "Confirm that this email address belongs to your Librium account.",
		button: "Confirm email",
		url,
		footer:
			"The link works for a day. If you didn't create a Librium account, ignore this email.",
	});

export const testEmail = (url: string) =>
	render({
		subject: "Librium can send email",
		intro:
			"You asked for a test from the admin page, and this is it. Invites and password links go out the same way.",
		button: "Back to the admin page",
		url,
		footer: "Nothing else to do.",
	});

/**
 * Only invites greet by name: the site's owner typed it. Names given at
 * sign-up come from anyone, for any address, and would let a stranger put
 * their own words in an email from Librium.
 */
export const inviteEmail = (url: string, name: string) =>
	render({
		subject: "Your Librium account is ready",
		greeting: name ? `Hi ${name},` : undefined,
		intro:
			"An account was made for you on Librium, a place to keep and read your ebooks on any device. Choose a password to start reading.",
		button: "Choose a password",
		url,
		footer:
			"The link works for 7 days. If you weren't expecting this, ignore this email.",
	});
