// Read a response body, aborting once the cap is exceeded — Content-Length is
// optional and lie-able, so it can't be the only guard.
export async function readCapped(
	res: Response,
	maxBytes: number,
): Promise<Uint8Array> {
	const declared = Number(res.headers.get("content-length") ?? 0);
	if (declared > maxBytes) {
		await res.body?.cancel();
		throw new Error("Response is too large.");
	}
	const reader = res.body?.getReader();
	if (!reader) {
		const buf = new Uint8Array(await res.arrayBuffer());
		if (buf.byteLength > maxBytes) {
			throw new Error("Response is too large.");
		}
		return buf;
	}
	const chunks: Uint8Array[] = [];
	let total = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			throw new Error("Response is too large.");
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}
