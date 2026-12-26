// "Chrome on Windows". The full text and the IP address stay on the server.
export const describeDevice = (userAgent: string): string => {
	const find = (names: [RegExp, string][]) =>
		names.find(([pattern]) => pattern.test(userAgent))?.[1];
	const browser = find([
		[/Edg/, "Edge"],
		[/OPR|Opera/, "Opera"],
		[/Firefox|FxiOS/, "Firefox"],
		[/Chrome|CriOS/, "Chrome"],
		[/Safari/, "Safari"],
	]);
	const system = find([
		[/iPhone/, "iPhone"],
		[/iPad/, "iPad"],
		[/Android/, "Android"],
		[/Windows/, "Windows"],
		[/Mac OS/, "Mac"],
		[/CrOS/, "Chromebook"],
		[/Linux/, "Linux"],
	]);
	return browser && system
		? `${browser} on ${system}`
		: (browser ?? system ?? "Unknown device");
};
