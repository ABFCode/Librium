// Sets the light before anything is painted, or a reload would first show another
// one. The same rules are in src/lib/sky.ts.
(() => {
	if (location.pathname.startsWith("/reader")) {
		return;
	}
	let saved = null;
	try {
		saved = localStorage.getItem("librium:sky");
	} catch {
		// Storage unavailable: by the clock.
	}
	const hour = new Date().getHours();
	const isDay =
		saved === "day" || saved === "dawn"
			? true
			: saved === "night" || saved === "dusk"
				? false
				: hour >= 6 && hour < 18;
	document.body.dataset.sky = isDay ? "day" : "night";
})();
