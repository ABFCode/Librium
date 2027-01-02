import { isKindleFile } from "./bookFiles";
import { kindleToEpub } from "./kindleToEpub";
import { convertTextToEpub } from "./textToEpubCore";

export const convertToEpub = (bytes: Uint8Array, fileName: string) =>
	isKindleFile(fileName)
		? kindleToEpub(bytes)
		: convertTextToEpub(bytes, fileName);
