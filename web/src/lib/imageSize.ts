export type ImageSize = { width: number; height: number };

// Enough for the size in nearly every file. A JPEG may have a large preview first.
const HEAD_BYTES = 128 * 1024;

const jpegSize = (view: DataView): ImageSize | undefined => {
	let at = 2;
	while (at + 9 < view.byteLength) {
		if (view.getUint8(at) !== 0xff) {
			return undefined;
		}
		const marker = view.getUint8(at + 1);
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		// The start of a frame, of any kind. The other three in this range are tables.
		if (
			marker >= 0xc0 &&
			marker <= 0xcf &&
			![0xc4, 0xc8, 0xcc].includes(marker)
		) {
			return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
		}
		at += 2 + view.getUint16(at + 2);
	}
	return undefined;
};

const webpSize = (view: DataView): ImageSize | undefined => {
	const kind = view.getUint32(12);
	if (kind === 0x56503820) {
		// "VP8 "
		return {
			width: view.getUint16(26, true) & 0x3fff,
			height: view.getUint16(28, true) & 0x3fff,
		};
	}
	if (kind === 0x5650384c) {
		// "VP8L"
		const bits = view.getUint32(21, true);
		return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
	}
	if (kind === 0x56503858) {
		// "VP8X"
		const three = (at: number) =>
			view.getUint16(at, true) | (view.getUint8(at + 2) << 16);
		return { width: three(24) + 1, height: three(27) + 1 };
	}
	return undefined;
};

const readSize = (view: DataView): ImageSize | undefined => {
	if (view.byteLength < 30) {
		return undefined;
	}
	const start = view.getUint32(0);
	if (start === 0x89504e47) {
		return { width: view.getUint32(16), height: view.getUint32(20) };
	}
	if (start === 0x47494638) {
		return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
	}
	if (start === 0x52494646 && view.getUint32(8) === 0x57454250) {
		return webpSize(view);
	}
	return start >>> 16 === 0xffd8 ? jpegSize(view) : undefined;
};

/**
 * How large a picture is, from the first bytes of its file, without decoding it.
 * Undefined for a kind that doesn't say, such as a drawing.
 */
export const imageSize = async (blob: Blob): Promise<ImageSize | undefined> => {
	try {
		const head = await blob.slice(0, HEAD_BYTES).arrayBuffer();
		const size = readSize(new DataView(head));
		return size && size.width > 0 && size.height > 0 ? size : undefined;
	} catch {
		return undefined;
	}
};
