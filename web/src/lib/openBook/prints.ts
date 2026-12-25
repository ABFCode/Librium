// Pictures that are decoded and can be put on the page in the same moment. An
// image would first show nothing, and then itself.
import { db, type LocalBookPicture } from "../db";

export type Print = { canvas: HTMLCanvasElement; drawnAt: number };

const MOST = 16;
let owner = db.name;
let prints = new Map<string, Print>();

type Which = Pick<LocalBookPicture, "bookId" | "sky" | "shape">;
const keyOf = ({ bookId, sky, shape }: Which) => `${bookId}/${sky}/${shape}`;

export const forgetPrints = () => {
	prints = new Map();
	owner = db.name;
};

export const readyPrint = (which: Which): Print | undefined => {
	if (owner !== db.name) {
		forgetPrints();
	}
	return prints.get(keyOf(which));
};

export const makePrint = async (picture: LocalBookPicture): Promise<Print> => {
	const ready = readyPrint(picture);
	if (ready?.drawnAt === picture.drawnAt) {
		return ready;
	}
	const bitmap = await createImageBitmap(picture.blob);
	const canvas = document.createElement("canvas");
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
	bitmap.close();
	const print = { canvas, drawnAt: picture.drawnAt };
	const key = keyOf(picture);
	prints.delete(key);
	prints.set(key, print);
	for (const old of prints.keys()) {
		if (prints.size <= MOST) {
			break;
		}
		prints.delete(old);
	}
	return print;
};
