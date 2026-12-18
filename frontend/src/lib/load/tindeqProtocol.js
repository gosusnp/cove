// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// Tindeq Progressor BLE protocol. Pure encoding and decoding, no I/O, so it is
// testable without hardware. Source: github.com/blims/Tindeq-Progressor-API
// (progressor_client.py). Everything on the wire is little-endian.

export const SERVICE_UUID = "7e4e1701-1ea6-40c9-9dcc-13d34ffead57";
// Notify: responses and weight samples.
export const DATA_UUID = "7e4e1702-1ea6-40c9-9dcc-13d34ffead57";
// Write: one opcode byte per command.
export const CONTROL_UUID = "7e4e1703-1ea6-40c9-9dcc-13d34ffead57";

export const CMD = {
	TARE: 100,
	START_WEIGHT: 101,
	STOP_WEIGHT: 102,
	GET_FIRMWARE: 107,
	SLEEP: 110,
	GET_BATTERY: 111,
};

export const RES = {
	CMD_RESPONSE: 0,
	WEIGHT: 1,
	RFD_PEAK: 2,
	RFD_PEAK_SERIES: 3,
	LOW_POWER: 4,
};

// Each weight record is float32 weight (kg) + uint32 timestamp (µs).
const SAMPLE_BYTES = 8;
const HEADER_BYTES = 2;

// Returns the single-byte payload for a command.
export function encodeCommand(opcode) {
	return new DataView(Uint8Array.of(opcode).buffer);
}

// Decodes one notification into
//   { type: "weight", samples: [{ kg, tMicros }] }
//   { type: "battery", millivolts }
//   { type: "lowPower" }
//   { type: "other", code }
// Malformed or truncated packets decode to { type: "other" } rather than
// throwing, so a bad packet never kills the notification stream.
export function decodeNotification(view) {
	if (!view || view.byteLength < HEADER_BYTES) {
		return { type: "other", code: null };
	}
	const code = view.getUint8(0);
	const length = view.getUint8(1);
	const end = Math.min(view.byteLength, HEADER_BYTES + length);

	if (code === RES.WEIGHT) {
		const samples = [];
		for (let i = HEADER_BYTES; i + SAMPLE_BYTES <= end; i += SAMPLE_BYTES) {
			samples.push({
				kg: view.getFloat32(i, true),
				tMicros: view.getUint32(i + 4, true),
			});
		}
		return { type: "weight", samples };
	}
	if (code === RES.LOW_POWER) {
		return { type: "lowPower" };
	}
	if (code === RES.CMD_RESPONSE && length === 4 && end - HEADER_BYTES === 4) {
		// The only 4-byte command response we request is battery voltage.
		return { type: "battery", millivolts: view.getUint32(HEADER_BYTES, true) };
	}
	return { type: "other", code };
}
