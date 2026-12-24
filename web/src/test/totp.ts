import { createHmac } from "node:crypto";

/** What an authenticator app shows for a key at a time (RFC 6238). */
export const totp = (base32Key: string, time = Date.now()): string => {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
	const bits = [...base32Key.replace(/[\s=]/g, "").toUpperCase()]
		.map((char) => alphabet.indexOf(char).toString(2).padStart(5, "0"))
		.join("");
	const key = Buffer.from(
		(bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
	);
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(time / 30_000)));
	const digest = createHmac("sha1", key).update(counter).digest();
	const offset = digest[digest.length - 1] & 15;
	const number = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
	return String(number).padStart(6, "0");
};
