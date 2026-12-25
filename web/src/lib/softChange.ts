/**
 * One look fades into the next. When that is cut short, by turning the phone or by
 * going on to yet another page, the browser calls it an error, though the page
 * itself has changed as it should.
 */
export const allowCutShortFades = () => {
	const start = document.startViewTransition?.bind(document);
	if (!start) {
		return;
	}
	document.startViewTransition = (change) => {
		const fade = start(change);
		fade.ready.catch(() => {});
		return fade;
	};
};
