// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { describe, expect, it } from "vitest";
import {
	HOLD_PHASE,
	HoldTracker,
	holdBand,
	releaseThreshold,
	ZONE,
} from "./hold.js";

// Feeds a constant load for ms milliseconds at 100 Hz starting at t0.
function feed(tracker, kg, ms, t0) {
	let s;
	for (let t = t0; t <= t0 + ms; t += 10) s = tracker.update(kg, t);
	return { snap: s, t: t0 + ms + 10 };
}

describe("band and release threshold", () => {
	it("requires the target and allows 10% above by default", () => {
		const { lowKg, highKg } = holdBand(20);
		expect(lowKg).toBe(20);
		expect(highKg).toBeCloseTo(22);
	});

	it("never goes below 0.5 kg", () => {
		expect(releaseThreshold(4)).toBe(0.5);
		expect(releaseThreshold(40)).toBe(2);
	});
});

describe("HoldTracker", () => {
	const make = () => new HoldTracker({ targetKg: 20, durationS: 5 });

	it("waits until the load first enters the band", () => {
		const h = make();
		const { snap } = feed(h, 10, 2000, 0);
		expect(snap.phase).toBe(HOLD_PHASE.WAITING);
		expect(snap.zone).toBe(ZONE.UNDER);
		expect(snap.heldS).toBe(0);
	});

	it("starts on entering the band and counts time in range", () => {
		const h = make();
		const { snap } = feed(h, 20, 2000, 0);
		expect(snap.phase).toBe(HOLD_PHASE.HOLDING);
		expect(snap.heldS).toBeCloseTo(2, 1);
		expect(snap.remainingS).toBeCloseTo(3, 1);
	});

	it("treats just under the target as under and the edges as in range", () => {
		const h = make();
		expect(h.update(19.9, 0).zone).toBe(ZONE.UNDER);
		expect(h.update(20, 10).zone).toBe(ZONE.IN);
		expect(h.update(22, 20).zone).toBe(ZONE.IN);
		expect(h.update(22.1, 30).zone).toBe(ZONE.OVER);
	});

	it("does not count time above or below the band", () => {
		const h = make();
		let r = feed(h, 20, 1000, 0);
		r = feed(h, 25, 3000, r.t); // over (>22)
		r = feed(h, 12, 3000, r.t); // under
		expect(r.snap.heldS).toBeCloseTo(1, 1);
		expect(r.snap.zone).toBe(ZONE.UNDER);
		expect(r.snap.phase).toBe(HOLD_PHASE.HOLDING);
	});

	it("keeps earned time across a dip and an early release", () => {
		const h = make();
		let r = feed(h, 20, 1000, 0);
		r = feed(h, 0, 1000, r.t); // let go early
		r = feed(h, 20, 1000, r.t); // pull again
		expect(r.snap.heldS).toBeCloseTo(2, 1);
		expect(r.snap.phase).toBe(HOLD_PHASE.HOLDING);
	});

	it("is done once the full time is earned, and stays done while loaded", () => {
		const h = make();
		const { snap } = feed(h, 20, 6000, 0);
		expect(snap.phase).toBe(HOLD_PHASE.DONE);
		expect(snap.heldS).toBe(5);
		expect(snap.remainingS).toBe(0);
	});

	it("is released after the load stays near zero for 300 ms", () => {
		const h = make();
		let r = feed(h, 20, 6000, 0);
		r = feed(h, 0, 200, r.t);
		expect(r.snap.phase).toBe(HOLD_PHASE.DONE);
		r = feed(h, 0, 200, r.t);
		expect(r.snap.phase).toBe(HOLD_PHASE.RELEASED);
	});

	it("restarts the release timer if the load comes back", () => {
		const h = make();
		let r = feed(h, 20, 6000, 0);
		r = feed(h, 0, 200, r.t);
		r = feed(h, 20, 20, r.t); // bounce
		r = feed(h, 0, 200, r.t);
		expect(r.snap.phase).toBe(HOLD_PHASE.DONE);
		r = feed(h, 0, 200, r.t);
		expect(r.snap.phase).toBe(HOLD_PHASE.RELEASED);
	});

	it("does not release before the hold is done", () => {
		const h = make();
		let r = feed(h, 20, 1000, 0);
		r = feed(h, 0, 2000, r.t);
		expect(r.snap.phase).toBe(HOLD_PHASE.HOLDING);
	});

	it("ignores a long gap between samples", () => {
		const h = make();
		h.update(20, 0);
		const snap = h.update(20, 10_000);
		expect(snap.heldS).toBeLessThan(0.3);
	});

	it("does not count a paused stretch after resetClock", () => {
		const h = make();
		h.update(20, 0);
		h.update(20, 100);
		h.resetClock();
		const snap = h.update(20, 5000);
		expect(snap.heldS).toBeCloseTo(0.1, 1);
	});
});
