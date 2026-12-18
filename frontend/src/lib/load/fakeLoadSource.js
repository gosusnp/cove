// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { BaseLoadSource, STATE } from "./loadSource.js";

// FakeLoadSource is a LoadSource with no hardware, for tests and the
// /design-elements showcase. Drive it by hand with push(kg), or start a
// simulated stream with startStream(fn, hz) where fn(tSeconds) returns kg.
// tare() zeroes against the most recent raw value, like the real device.
export class FakeLoadSource extends BaseLoadSource {
	constructor(opts) {
		super(opts);
		this.rawKg = 0;
		this.offset = 0;
		this.timer = null;
		this.tareCalls = 0;
		this.failConnect = null;
	}

	async connect() {
		this.error.value = null;
		this.state.value = STATE.CONNECTING;
		if (this.failConnect) {
			this.state.value = STATE.ERROR;
			this.error.value = this.failConnect;
			return;
		}
		this.deviceName.value = "Fake Progressor";
		this.state.value = STATE.CONNECTED;
	}

	async disconnect() {
		this.stopStream();
		this.deviceName.value = null;
		this.state.value = STATE.DISCONNECTED;
	}

	async tare() {
		this.tareCalls++;
		this.offset = this.rawKg;
	}

	// Emits one sample as if it came from the sensor.
	push(rawKg, tMs = Date.now()) {
		this.rawKg = rawKg;
		this.emit(rawKg - this.offset, tMs);
	}

	// Simulates an unexpected link loss.
	drop() {
		this.stopStream();
		this.deviceName.value = null;
		this.error.value = "Connection lost";
		this.state.value = STATE.ERROR;
	}

	startStream(fn, hz = 80) {
		this.stopStream();
		const start = Date.now();
		this.timer = setInterval(() => {
			this.push(fn((Date.now() - start) / 1000));
		}, 1000 / hz);
	}

	stopStream() {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}
}
