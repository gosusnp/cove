// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { HOLD_PHASE, HoldTracker } from "../lib/load/hold.js";

// Smoothing window for the value the tracker sees, so noise near a band edge
// does not flicker the zone.
const SMOOTH_MS = 150;
// Minimum gap between published snapshots (~15 Hz). Samples arrive at ~80 Hz
// and must not each trigger a render.
const PUBLISH_MS = 1000 / 15;

// useLoadHold runs a hold-at-target for the current checklist item against a
// LoadSource. It restarts whenever the item (itemKey) changes, and calls
// onReleased(itemKey) once, after the hold is complete and the load has gone
// back to zero.
//
// Returns signals so only the components that read them re-render:
//   snapshot  — { phase, zone, tone, counting, kg, heldS, remainingS, targetKg,
//               lowKg, okLowKg, okHighKg, highKg }
//               or null while inactive. Published at ~15 Hz and on phase change.
//   remaining — seconds of hold time left (full duration until the hold starts),
//               or null while inactive. Shaped like useGuideTimer's remaining.
//   gate      — true while the hold is counting or finished, false while the
//               load is out of range. Lets the countdown dim when not counting.
//
// Props:
//   source    — a LoadSource
//   active    — hold mode on for this item
//   running   — session timer running; nothing counts while paused
//   itemKey   — key of the current item
//   targetKg  — target load in kg
//   durationS — total in-range time required
//   onReleased — called with itemKey when the hold is complete and released
export function useLoadHold({
	source,
	active,
	running,
	itemKey,
	targetKg,
	durationS,
	onReleased,
}) {
	const snapshot = useSignal(null);
	const remaining = useSignal(null);
	const gate = useSignal(true);
	const runningRef = useRef(running);
	runningRef.current = running;
	const onReleasedRef = useRef(onReleased);
	onReleasedRef.current = onReleased;

	const live = active && itemKey != null && targetKg > 0 && durationS > 0;

	useEffect(() => {
		if (!live) {
			snapshot.value = null;
			remaining.value = null;
			gate.value = true;
			return;
		}
		const tracker = new HoldTracker({ targetKg, durationS });
		let lastPhase = tracker.phase;
		let lastPublish = 0;
		let released = false;

		const publish = (snap) => {
			snapshot.value = snap;
			remaining.value = snap.remainingS;
			gate.value = snap.counting || snap.phase === HOLD_PHASE.DONE;
		};
		publish(tracker.snapshot());
		gate.value = false;

		const unsubscribe = source.subscribe(({ tMs }) => {
			if (!runningRef.current) {
				tracker.resetClock();
				return;
			}
			const kg = source.buffer.meanWithin(SMOOTH_MS);
			if (kg == null) return;
			const snap = tracker.update(kg, tMs);
			const now = performance.now();
			if (snap.phase !== lastPhase || now - lastPublish >= PUBLISH_MS) {
				lastPhase = snap.phase;
				lastPublish = now;
				publish(snap);
			}
			if (snap.phase === HOLD_PHASE.RELEASED && !released) {
				released = true;
				onReleasedRef.current?.(itemKey);
			}
		});
		return unsubscribe;
	}, [source, live, itemKey, targetKg, durationS]);

	return { snapshot, remaining, gate };
}
