// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { signal } from "@preact/signals";
import { RingBuffer } from "./ringBuffer.js";

// Connection states shared by every LoadSource.
export const STATE = {
	DISCONNECTED: "disconnected",
	CONNECTING: "connecting",
	CONNECTED: "connected",
	ERROR: "error",
};

// LoadSource is the seam between a force sensor and the UI. Implementations:
// FakeLoadSource (tests, /design-elements) and TindeqLoadSource (BLE).
//
//   state          signal<STATE>   connection state
//   error          signal<string|null>  last user-presentable failure
//   deviceName     signal<string|null>  connected device name
//   buffer         RingBuffer      samples in kg, written at the sensor rate
//   connect()      Promise         must be called from a user gesture on web
//   disconnect()   Promise
//   tare()         Promise
//   subscribe(cb)  () => void      cb({ kg, tMs }) per sample; returns unsubscribe
//
// Samples are always kg. Convert for display with convertFitnessWeight.
// BaseLoadSource holds the shared plumbing so implementations only add I/O.
export class BaseLoadSource {
	constructor({ bufferSize } = {}) {
		this.state = signal(STATE.DISCONNECTED);
		this.error = signal(null);
		this.deviceName = signal(null);
		this.buffer = new RingBuffer(bufferSize);
		this.listeners = new Set();
	}

	subscribe(cb) {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}

	// Called by implementations for each decoded sample.
	emit(kg, tMs) {
		this.buffer.push(kg, tMs);
		for (const cb of this.listeners) cb({ kg, tMs });
	}
}
