// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";

const TICK_MS = 250;

// useGuideTimer counts down the current checklist item in guide mode.
//
// The countdown is timestamp-based (an end time, not a decremented counter) so
// backgrounding or a throttled interval never loses time. It restarts whenever
// the cursor moves (cursorKey) and holds while the session is paused (running
// false). At zero it calls onComplete(cursorKey) exactly once for that cursor.
//
// Turning guide mode off and back on restarts the current item at its full
// duration. This is intended: off is a clean slate, and the countdown never
// resumes from a stale position. Pausing the session, by contrast, holds the
// remaining time.
//
// Returns { remaining, durationS }: remaining is a signal holding the seconds
// left (or null when there is nothing to count down). Components that read
// remaining.value re-render on each tick; the caller should not.
//
// Props:
//   enabled    — guide mode on
//   running    — session timer running (false while paused or ended)
//   cursorKey  — key of the current item, or null
//   durationS  — duration of the current item in seconds, or null for reps
//   onComplete — called with cursorKey when the countdown reaches zero
export function useGuideTimer({
	enabled,
	running,
	cursorKey,
	durationS,
	onComplete,
}) {
	const remaining = useSignal(null);
	const endAtRef = useRef(null);
	const completedRef = useRef(null);
	const runningRef = useRef(running);
	runningRef.current = running;
	const onCompleteRef = useRef(onComplete);
	onCompleteRef.current = onComplete;

	const active = enabled && cursorKey != null && durationS > 0;

	// Restart on cursor, duration or mode change.
	useEffect(() => {
		completedRef.current = null;
		if (!active) {
			remaining.value = null;
			endAtRef.current = null;
			return;
		}
		remaining.value = durationS;
		endAtRef.current = runningRef.current
			? Date.now() + durationS * 1000
			: null;
	}, [active, cursorKey, durationS]);

	// Hold on pause, continue on resume.
	useEffect(() => {
		if (!active || remaining.value == null) return;
		if (running) {
			if (endAtRef.current == null) {
				endAtRef.current = Date.now() + remaining.value * 1000;
			}
		} else if (endAtRef.current != null) {
			remaining.value = Math.max(0, (endAtRef.current - Date.now()) / 1000);
			endAtRef.current = null;
		}
	}, [running]);

	// Tick while counting.
	useEffect(() => {
		if (!active || !running) return;
		const id = setInterval(() => {
			if (endAtRef.current == null) return;
			const left = Math.max(0, (endAtRef.current - Date.now()) / 1000);
			remaining.value = left;
			if (left <= 0 && completedRef.current !== cursorKey) {
				completedRef.current = cursorKey;
				onCompleteRef.current?.(cursorKey);
			}
		}, TICK_MS);
		return () => clearInterval(id);
	}, [active, running, cursorKey]);

	return { remaining, durationS: active ? durationS : null };
}
