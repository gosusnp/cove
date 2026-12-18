// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// RingBuffer is a fixed-capacity store for load samples. The sensor streams at
// a high rate, so samples land here and the UI reads the latest value on its
// own schedule. Writing every sample to a signal would re-render per sample.
export class RingBuffer {
	constructor(capacity = 4096) {
		this.capacity = capacity;
		this.kg = new Float32Array(capacity);
		this.t = new Float64Array(capacity);
		this.count = 0;
		this.head = 0;
	}

	push(kg, tMs) {
		this.kg[this.head] = kg;
		this.t[this.head] = tMs;
		this.head = (this.head + 1) % this.capacity;
		if (this.count < this.capacity) this.count++;
	}

	// Most recent sample, or null when empty.
	latest() {
		if (this.count === 0) return null;
		const i = (this.head - 1 + this.capacity) % this.capacity;
		return { kg: this.kg[i], tMs: this.t[i] };
	}

	// Mean kg of samples within windowMs of the latest sample, or null when
	// empty. Smooths sensor jitter for display; relative to the newest sample's
	// own timestamp so it works with any time base.
	meanWithin(windowMs) {
		const last = this.latest();
		if (!last) return null;
		let sum = 0;
		let n = 0;
		for (let k = 0; k < this.count; k++) {
			const i = (this.head - 1 - k + this.capacity * 2) % this.capacity;
			if (last.tMs - this.t[i] > windowMs) break;
			sum += this.kg[i];
			n++;
		}
		return sum / n;
	}

	// Samples oldest to newest.
	snapshot() {
		const out = [];
		const start = (this.head - this.count + this.capacity) % this.capacity;
		for (let n = 0; n < this.count; n++) {
			const i = (start + n) % this.capacity;
			out.push({ kg: this.kg[i], tMs: this.t[i] });
		}
		return out;
	}

	clear() {
		this.count = 0;
		this.head = 0;
	}
}
