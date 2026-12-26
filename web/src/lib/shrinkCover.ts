// Some books have a cover of 10 MB and more, which is refused by the server, slow
// to show and never seen at that size.
const LARGE = 2 * 1024 * 1024;
const MOST_PIXELS = 1800;

/** The same picture, small enough. As it is when that can't be done. */
export const shrinkCover = async (blob: Blob): Promise<Blob> => {
	if (blob.size <= LARGE) {
		return blob;
	}
	try {
		const picture = await createImageBitmap(blob);
		const scale = Math.min(
			1,
			MOST_PIXELS / Math.max(picture.width, picture.height),
		);
		const canvas = document.createElement("canvas");
		canvas.width = Math.round(picture.width * scale);
		canvas.height = Math.round(picture.height * scale);
		const pen = canvas.getContext("2d");
		if (!pen) {
			return blob;
		}
		// JPEG has no transparency, and would make it black.
		pen.fillStyle = "#fff";
		pen.fillRect(0, 0, canvas.width, canvas.height);
		pen.imageSmoothingQuality = "high";
		pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
		picture.close();
		const small = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, "image/jpeg", 0.88),
		);
		return small && small.size < blob.size ? small : blob;
	} catch {
		return blob;
	}
};
