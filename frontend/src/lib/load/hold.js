// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// Hold-at-target logic: hold a load inside a band for a set total time.
// Pure and clock-free (time comes from sample timestamps), so it is testable
// with the fake load source.
//
// Rules:
//   - The hold starts the first time the load enters the band; no start button.
//   - Time accumulates only while the load is in the band. Dips out of the band,
//     or letting go early, keep what was already earned: time under tension is
//     the goal, not an unbroken hold.
//   - Once the full time is earned the phase is DONE. The hold is RELEASED when
//     the load then stays near zero for RELEASE_MS, which is the cue to advance.

export const HOLD_PHASE = {
	WAITING: "waiting",
	HOLDING: "holding",
	DONE: "done",
	RELEASED: "released",
};

export const ZONE = { UNDER: "under", IN: "in", OVER: "over" };

// The target is a minimum: nothing below it counts. Up to 10% above is allowed;
// pulling harder than that is too much for the exercise.
export const TOLERANCE_BELOW = 0;
export const TOLERANCE_ABOVE = 0.1;
// Absorbs float32 rounding at the band edges; far below sensor noise.
const EDGE_EPS = 1e-4;
// The load must stay below the release threshold this long to count as let go.
export const RELEASE_MS = 300;
// A gap between samples longer than this (link hiccup) is not counted as time.
const MAX_STEP_MS = 250;

// Band edges in kg.
export function holdBand(
	targetKg,
	{ below = TOLERANCE_BELOW, above = TOLERANCE_ABOVE } = {},
) {
	return {
		lowKg: targetKg * (1 - below),
		highKg: targetKg * (1 + above),
	};
}

// Below this the hold counts as released: 5% of target, at least 0.5 kg so
// sensor noise around zero never blocks it.
export function releaseThreshold(targetKg) {
	return Math.max(0.5, targetKg * 0.05);
}

export class HoldTracker {
	constructor({ targetKg, durationS, tolerance, releaseMs = RELEASE_MS }) {
		this.targetKg = targetKg;
		this.durationS = durationS;
		this.releaseMs = releaseMs;
		const { lowKg, highKg } = holdBand(targetKg, tolerance);
		this.lowKg = lowKg;
		this.highKg = highKg;
		this.releaseKg = releaseThreshold(targetKg);
		this.phase = HOLD_PHASE.WAITING;
		this.heldS = 0;
		this.kg = 0;
		this.zone = ZONE.UNDER;
		this.lastT = null;
		this.belowSince = null;
	}

	// Forget the previous sample time, so a paused stretch is not counted.
	resetClock() {
		this.lastT = null;
	}

	// Feeds one (smoothed) sample and returns the new snapshot.
	update(kg, tMs) {
		this.kg = kg;
		this.zone =
			kg < this.lowKg - EDGE_EPS
				? ZONE.UNDER
				: kg > this.highKg + EDGE_EPS
					? ZONE.OVER
					: ZONE.IN;
		const dtMs =
			this.lastT == null
				? 0
				: Math.min(Math.max(tMs - this.lastT, 0), MAX_STEP_MS);
		this.lastT = tMs;

		if (this.phase === HOLD_PHASE.RELEASED) return this.snapshot();

		if (this.phase === HOLD_PHASE.WAITING && this.zone === ZONE.IN) {
			this.phase = HOLD_PHASE.HOLDING;
		}
		if (this.phase === HOLD_PHASE.HOLDING && this.zone === ZONE.IN) {
			this.heldS = Math.min(this.durationS, this.heldS + dtMs / 1000);
			if (this.heldS >= this.durationS) this.phase = HOLD_PHASE.DONE;
		}
		if (this.phase === HOLD_PHASE.DONE) {
			if (kg < this.releaseKg) {
				this.belowSince ??= tMs;
				if (tMs - this.belowSince >= this.releaseMs) {
					this.phase = HOLD_PHASE.RELEASED;
				}
			} else {
				this.belowSince = null;
			}
		}
		return this.snapshot();
	}

	snapshot() {
		return {
			phase: this.phase,
			zone: this.zone,
			kg: this.kg,
			heldS: this.heldS,
			remainingS: Math.max(0, this.durationS - this.heldS),
			targetKg: this.targetKg,
			lowKg: this.lowKg,
			highKg: this.highKg,
		};
	}
}
