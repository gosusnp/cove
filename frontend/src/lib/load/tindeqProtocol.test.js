// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { describe, expect, it } from "vitest";
import {
	CMD,
	decodeNotification,
	encodeCommand,
	RES,
} from "./tindeqProtocol.js";

function packet(code, bytes) {
	const buf = new Uint8Array([code, bytes.length, ...bytes]);
	return new DataView(buf.buffer);
}

function sample(kg, t) {
	const b = new DataView(new ArrayBuffer(8));
	b.setFloat32(0, kg, true);
	b.setUint32(4, t, true);
	return [...new Uint8Array(b.buffer)];
}

describe("encodeCommand", () => {
	it("is a single opcode byte", () => {
		const v = encodeCommand(CMD.TARE);
		expect(v.byteLength).toBe(1);
		expect(v.getUint8(0)).toBe(100);
	});
});

describe("decodeNotification", () => {
	it("decodes multiple weight samples", () => {
		const msg = decodeNotification(
			packet(RES.WEIGHT, [...sample(12.5, 1000), ...sample(13, 13000)]),
		);
		expect(msg.type).toBe("weight");
		expect(msg.samples).toEqual([
			{ kg: 12.5, tMicros: 1000 },
			{ kg: 13, tMicros: 13000 },
		]);
	});

	it("ignores a truncated trailing record", () => {
		const msg = decodeNotification(
			packet(RES.WEIGHT, [...sample(1, 1), 0, 0, 0]),
		);
		expect(msg.samples).toHaveLength(1);
	});

	it("decodes battery millivolts", () => {
		const msg = decodeNotification(
			packet(RES.CMD_RESPONSE, [0x10, 0x0f, 0, 0]),
		);
		expect(msg).toEqual({ type: "battery", millivolts: 3856 });
	});

	it("decodes low power", () => {
		expect(decodeNotification(packet(RES.LOW_POWER, [])).type).toBe("lowPower");
	});

	it("never throws on junk", () => {
		expect(decodeNotification(null).type).toBe("other");
		expect(decodeNotification(new DataView(new ArrayBuffer(1))).type).toBe(
			"other",
		);
	});
});
