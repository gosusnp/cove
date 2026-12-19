// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// Hold-at-target logic: hold a load inside a band for a set total time.
// Pure and clock-free (time comes from sample timestamps), so it is testable
// with the fake load source.
//
// Rules:
//   - The hold starts the first time the load reaches the target; no start button.
//   - Time accumulates only while the load is in the counting band. Once the hold
//     has started that band extends a little below the target (hysteresis), so a
//     slight sag does not stop the clock. Dips out of the band, or letting go
//     early, keep what was already earned: time under tension is the goal, not
//     an unbroken hold.
//   - Once the full time is earned the phase is DONE. The hold is RELEASED when
//     the load then stays near zero for RELEASE_MS, which is the cue to advance.

export const HOLD_PHASE = {
	WAITING: "waiting",
	HOLDING: "holding",
	DONE: "done",
	RELEASED: "released",
};

// Zones, from the least to the most load:
//   under  — below the counting band
//   low    — just below the target; counts only once the hold has started
//   in     — the target up to 10% above it
//   high   — 10% to 25% above the target; counts, but is a warning
//   over   — above the counting band
export const ZONE = {
	UNDER: "under",
	LOW: "low",
	IN: "in",
	HIGH: "high",
	OVER: "over",
};

// How the UI should present the live state.
export const TONE = {
	NEUTRAL: "neutral",
	OK: "ok",
	WARN: "warn",
	ERROR: "error",
};

// The target is a minimum to start. Once started, up to 5% below it still counts.
// Up to 10% above is the ideal range; up to 25% above still counts but warns.
export const TOLERANCE_BELOW = 0.05;
export const TOLERANCE_ABOVE = 0.1;
export const TOLERANCE_ABOVE_MAX = 0.25;
// Absorbs float32 rounding at the band edges; far below sensor noise.
const EDGE_EPS = 1e-4;
// The load must stay below the release threshold this long to count as let go.
export const RELEASE_MS = 300;
// A gap between samples longer than this (link hiccup) is not counted as time.
const MAX_STEP_MS = 250;

// Band edges in kg: lowKg..highKg is the counting band, targetKg..okHighKg the
// ideal range inside it.
export function holdBand(
	targetKg,
	{
		below = TOLERANCE_BELOW,
		above = TOLERANCE_ABOVE,
		aboveMax = TOLERANCE_ABOVE_MAX,
	} = {},
) {
	return {
		lowKg: targetKg * (1 - below),
		okLowKg: targetKg,
		okHighKg: targetKg * (1 + above),
		highKg: targetKg * (1 + aboveMax),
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
		const { lowKg, okLowKg, okHighKg, highKg } = holdBand(targetKg, tolerance);
		this.lowKg = lowKg;
		this.okLowKg = okLowKg;
		this.okHighKg = okHighKg;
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
				: kg < this.okLowKg - EDGE_EPS
					? ZONE.LOW
					: kg <= this.okHighKg + EDGE_EPS
						? ZONE.IN
						: kg <= this.highKg + EDGE_EPS
							? ZONE.HIGH
							: ZONE.OVER;
		const dtMs =
			this.lastT == null
				? 0
				: Math.min(Math.max(tMs - this.lastT, 0), MAX_STEP_MS);
		this.lastT = tMs;

		if (this.phase === HOLD_PHASE.RELEASED) return this.snapshot();

		if (this.phase === HOLD_PHASE.WAITING && this.canStart()) {
			this.phase = HOLD_PHASE.HOLDING;
		}
		if (this.phase === HOLD_PHASE.HOLDING && this.counts()) {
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

	// At the target and not past the counting band (the ideal range plus the high
	// warning zone): enough to start the hold, and always counts.
	canStart() {
		return this.zone === ZONE.IN || this.zone === ZONE.HIGH;
	}

	// Whether the current load earns time. The low zone counts only once started.
	counts() {
		return (
			this.canStart() ||
			(this.zone === ZONE.LOW && this.phase === HOLD_PHASE.HOLDING)
		);
	}

	// Only flagged while holding: before the start, and once done, warnings are noise.
	tone() {
		if (this.phase !== HOLD_PHASE.HOLDING) {
			return TONE.NEUTRAL;
		}
		switch (this.zone) {
			case ZONE.IN:
				return TONE.OK;
			case ZONE.LOW:
			case ZONE.HIGH:
				return TONE.WARN;
			default:
				return TONE.ERROR;
		}
	}

	snapshot() {
		return {
			phase: this.phase,
			zone: this.zone,
			tone: this.tone(),
			counting: this.counts(),
			kg: this.kg,
			heldS: this.heldS,
			remainingS: Math.max(0, this.durationS - this.heldS),
			targetKg: this.targetKg,
			lowKg: this.lowKg,
			okLowKg: this.okLowKg,
			okHighKg: this.okHighKg,
			highKg: this.highKg,
		};
	}
}
