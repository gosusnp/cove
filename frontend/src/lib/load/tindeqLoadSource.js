// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { BleClient } from "@capacitor-community/bluetooth-le";
import { BaseLoadSource, STATE } from "./loadSource.js";
import {
	CMD,
	CONTROL_UUID,
	DATA_UUID,
	decodeNotification,
	encodeCommand,
	SERVICE_UUID,
} from "./tindeqProtocol.js";

// TindeqLoadSource streams weight from a Tindeq Progressor over BLE. The same
// code runs on Android (native plugin) and web (Web Bluetooth, Chromium only).
//
// connect() opens the device picker, so call it from a click handler: web
// requires a user gesture.
// Samples averaged to find zero when taring.
const TARE_WINDOW_MS = 500;

export class TindeqLoadSource extends BaseLoadSource {
	constructor(opts) {
		super(opts);
		this.deviceId = null;
		this.initialized = false;
		this.expectedDisconnect = false;
		this.generation = 0;
		// Software tare offset in kg, subtracted from every sample.
		this.offset = 0;
	}

	async connect() {
		if (this.state.value === STATE.CONNECTING) return;
		// Each connect attempt gets a generation. disconnect() bumps it, so an
		// attempt still waiting on the picker or the link notices it was
		// cancelled after each await and tears down whatever it opened.
		const gen = ++this.generation;
		const stale = () => gen !== this.generation;
		this.error.value = null;
		this.state.value = STATE.CONNECTING;
		this.expectedDisconnect = false;
		this.offset = 0;
		let deviceId = null;
		// A cancelled attempt must not tear down a link that a newer attempt has
		// since opened to the same device.
		const releaseStale = async () => {
			if (deviceId && this.deviceId !== deviceId) await this.teardown(deviceId);
		};
		try {
			if (!this.initialized) {
				await BleClient.initialize({ androidNeverForLocation: true });
				this.initialized = true;
			}
			if (stale()) return;
			// The Progressor advertises as "Progressor_<id>"; it may not
			// advertise the service UUID, so filter by name and request the
			// service as optional so it is accessible after connecting.
			const device = await BleClient.requestDevice({
				namePrefix: "Progressor",
				optionalServices: [SERVICE_UUID],
			});
			if (stale()) return;
			deviceId = device.deviceId;
			this.deviceId = deviceId;
			await BleClient.connect(deviceId, () => this.onLinkLost(gen));
			if (stale()) return await releaseStale();
			await BleClient.startNotifications(
				deviceId,
				SERVICE_UUID,
				DATA_UUID,
				(view) => this.onNotification(view),
			);
			if (stale()) return await releaseStale();
			await this.command(CMD.START_WEIGHT);
			if (stale()) return await releaseStale();
			this.deviceName.value = device.name ?? "Progressor";
			this.state.value = STATE.CONNECTED;
		} catch (err) {
			if (stale()) {
				// Cancelled mid-flight: disconnect() already set the state.
				await releaseStale();
				return;
			}
			await this.cleanup();
			if (isUserCancel(err)) {
				// Closing the picker is not a failure.
				this.state.value = STATE.DISCONNECTED;
				return;
			}
			this.error.value = describeError(err);
			this.state.value = STATE.ERROR;
		}
	}

	async disconnect() {
		this.generation++;
		this.expectedDisconnect = true;
		await this.cleanup();
		this.deviceName.value = null;
		this.error.value = null;
		this.state.value = STATE.DISCONNECTED;
	}

	// Software tare. The device's own tare opcode (100) had no visible effect
	// on a real Progressor while streaming, so zero against the recent average
	// here instead: subtract it from every later sample.
	async tare() {
		if (this.state.value !== STATE.CONNECTED) return;
		const recent = this.buffer.meanWithin(TARE_WINDOW_MS);
		if (recent == null) return;
		this.offset += recent;
		// Drop samples that predate the new zero.
		this.buffer.clear();
	}

	command(opcode) {
		return BleClient.write(
			this.deviceId,
			SERVICE_UUID,
			CONTROL_UUID,
			encodeCommand(opcode),
		);
	}

	onNotification(view) {
		const msg = decodeNotification(view);
		if (msg.type === "weight") {
			for (const s of msg.samples)
				this.emit(s.kg - this.offset, s.tMicros / 1000);
		}
	}

	// gen ignores a late callback from a connection that was already replaced.
	onLinkLost(gen) {
		if (gen !== this.generation || this.expectedDisconnect) return;
		this.deviceName.value = null;
		this.error.value = "Connection lost";
		this.state.value = STATE.ERROR;
	}

	// Tears down the current device, if any.
	async cleanup() {
		const id = this.deviceId;
		this.deviceId = null;
		// Our own teardown must not read as a lost link.
		this.expectedDisconnect = true;
		await this.teardown(id);
	}

	// Best-effort teardown of one device; every step may fail if the link is
	// already gone.
	async teardown(id) {
		if (!id) return;
		if (this.deviceId === id) this.deviceId = null;
		try {
			await BleClient.write(
				id,
				SERVICE_UUID,
				CONTROL_UUID,
				encodeCommand(CMD.STOP_WEIGHT),
			);
		} catch {}
		try {
			await BleClient.stopNotifications(id, SERVICE_UUID, DATA_UUID);
		} catch {}
		try {
			await BleClient.disconnect(id);
		} catch {}
	}
}

function isUserCancel(err) {
	const msg = String(err?.message ?? err);
	return /cancel|user cancelled|no device selected/i.test(msg);
}

function describeError(err) {
	const msg = String(err?.message ?? err);
	if (/not supported|unsupported|not available/i.test(msg)) {
		return "Bluetooth isn't available on this device or browser.";
	}
	if (/permission|denied/i.test(msg)) {
		return "Bluetooth permission was denied.";
	}
	return "Couldn't connect to the Progressor.";
}
