// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { describe, expect, it } from "vitest";
import {
	HOLD_PHASE,
	HoldTracker,
	holdBand,
	releaseThreshold,
	TONE,
	ZONE,
} from "./hold.js";

// Feeds a constant load for ms milliseconds at 100 Hz starting at t0.
function feed(tracker, kg, ms, t0) {
	let s;
	for (let t = t0; t <= t0 + ms; t += 10) s = tracker.update(kg, t);
	return { snap: s, t: t0 + ms + 10 };
}

describe("band and release threshold", () => {
	it("counts from 5% below to 25% above, with 10% above as ideal", () => {
		const { lowKg, okLowKg, okHighKg, highKg } = holdBand(20);
		expect(lowKg).toBeCloseTo(19);
		expect(okLowKg).toBe(20);
		expect(okHighKg).toBeCloseTo(22);
		expect(highKg).toBeCloseTo(25);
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

	it("classifies the load into five zones", () => {
		const h = make();
		expect(h.update(18.9, 0).zone).toBe(ZONE.UNDER);
		expect(h.update(19, 10).zone).toBe(ZONE.LOW);
		expect(h.update(19.9, 20).zone).toBe(ZONE.LOW);
		expect(h.update(20, 30).zone).toBe(ZONE.IN);
		expect(h.update(22, 40).zone).toBe(ZONE.IN);
		expect(h.update(22.1, 50).zone).toBe(ZONE.HIGH);
		expect(h.update(25, 60).zone).toBe(ZONE.HIGH);
		expect(h.update(25.1, 70).zone).toBe(ZONE.OVER);
	});

	it("does not start the hold in the low zone", () => {
		const h = make();
		const { snap } = feed(h, 19.5, 2000, 0);
		expect(snap.phase).toBe(HOLD_PHASE.WAITING);
		expect(snap.heldS).toBe(0);
		expect(snap.counting).toBe(false);
	});

	it("keeps counting in the low zone once the hold has started", () => {
		const h = make();
		let r = feed(h, 20, 1000, 0);
		r = feed(h, 19.5, 1000, r.t);
		expect(r.snap.zone).toBe(ZONE.LOW);
		expect(r.snap.heldS).toBeCloseTo(2, 1);
	});

	it("counts time in the high zone, and starts the hold there", () => {
		const h = make();
		const { snap } = feed(h, 24, 2000, 0);
		expect(snap.phase).toBe(HOLD_PHASE.HOLDING);
		expect(snap.heldS).toBeCloseTo(2, 1);
	});

	it("does not count time under 95% or over 125%", () => {
		const h = make();
		let r = feed(h, 20, 1000, 0);
		r = feed(h, 30, 3000, r.t); // over
		r = feed(h, 12, 3000, r.t); // under
		expect(r.snap.heldS).toBeCloseTo(1, 1);
		expect(r.snap.zone).toBe(ZONE.UNDER);
		expect(r.snap.phase).toBe(HOLD_PHASE.HOLDING);
	});

	it("flags nothing before the hold starts", () => {
		const h = make();
		expect(feed(h, 5, 100, 0).snap.tone).toBe(TONE.NEUTRAL);
		expect(feed(h, 19.5, 100, 200).snap.tone).toBe(TONE.NEUTRAL);
	});

	it("flags ok, warning and error tones while holding", () => {
		const h = make();
		let r = feed(h, 20, 100, 0);
		expect(r.snap.tone).toBe(TONE.OK);
		r = feed(h, 19.5, 100, r.t);
		expect(r.snap.tone).toBe(TONE.WARN);
		r = feed(h, 24, 100, r.t);
		expect(r.snap.tone).toBe(TONE.WARN);
		r = feed(h, 30, 100, r.t);
		expect(r.snap.tone).toBe(TONE.ERROR);
		r = feed(h, 10, 100, r.t);
		expect(r.snap.tone).toBe(TONE.ERROR);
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
