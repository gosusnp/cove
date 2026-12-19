// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { convertFitnessWeight } from "../../hooks/useUnitPreferences.js";
import { HOLD_PHASE, TONE, ZONE } from "../../lib/load/hold.js";
import { STATE } from "../../lib/load/loadSource.js";

// Scale runs 0 to this multiple of the target, so the band sits mid-bar with
// room above it to show an over-pull.
const SCALE = 1.5;
// Without a target the live value is smoothed over this window for display.
const SMOOTH_MS = 200;
const REFRESH_MS = 1000 / 15;

function statusText(s) {
	if (s.phase === HOLD_PHASE.DONE || s.phase === HOLD_PHASE.RELEASED) {
		return "Release";
	}
	switch (s.zone) {
		case ZONE.IN:
			return "In range";
		case ZONE.HIGH:
			return "Ease off a little";
		case ZONE.OVER:
			return "Ease off";
		case ZONE.LOW:
			return s.phase === HOLD_PHASE.HOLDING
				? "Pull a little harder"
				: "Pull harder";
		default:
			return "Pull harder";
	}
}

const TONE_COLOR = {
	[TONE.OK]: "var(--color-highlight)",
	[TONE.WARN]: "var(--color-warning)",
	[TONE.ERROR]: "var(--color-error)",
	[TONE.NEUTRAL]: "var(--color-muted)",
};

// LoadMeter is the live force display, shown whenever a sensor is connected so
// the layout does not jump between items. It is always the same height:
//   - on a load-hold item: the number over the target, the band shaded on a
//     bar, a needle at the live value, and a text status (never colour alone);
//   - otherwise: just the live number, with an empty bar.
//
// `snapshot` is a signal from useLoadHold (null when no hold is active); reading
// it here keeps ~15 Hz updates inside this component.
//
// Props:
//   source   — a LoadSource
//   snapshot — signal holding the hold snapshot, or null
//   unit     — display unit, "kg" or "lb"
export function LoadMeter({ source, snapshot, unit }) {
	const connected = source.state.value === STATE.CONNECTED;
	const hold = snapshot.value;
	const live = useSignal(null);

	// With no hold running, read the live value from the buffer.
	useEffect(() => {
		if (!connected || hold) {
			live.value = null;
			return;
		}
		let frame;
		let last = 0;
		const tick = (now) => {
			if (now - last >= REFRESH_MS) {
				last = now;
				live.value = source.buffer.meanWithin(SMOOTH_MS);
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [source, connected, hold != null]);

	if (!connected) return null;

	const kg = hold ? hold.kg : live.value;
	const show = (v) => convertFitnessWeight(v, "kg", unit).toFixed(2);
	const value = kg == null ? "—" : show(kg);
	const max = hold ? hold.targetKg * SCALE : 1;
	const pct = (v) => `${Math.min(1, Math.max(0, v / max)) * 100}%`;
	const tone = hold?.tone ?? TONE.NEUTRAL;
	// The warning edges are shaded only once the hold has started.
	const edge =
		hold?.phase === HOLD_PHASE.HOLDING
			? "var(--color-warning-bg)"
			: "var(--color-border)";

	return (
		<div class="flex flex-col gap-1.5">
			<div class="flex h-6 items-baseline justify-between gap-3">
				<span
					class="text-lg font-semibold tabular-nums"
					style={{ color: "var(--color-text)" }}
				>
					<output aria-label={`Live load ${value} ${unit}`}>{value}</output>
					{hold ? ` / ${show(hold.targetKg)}` : ""}
					<span class="text-sm font-normal"> {unit}</span>
				</span>
				<span class="text-sm font-semibold" style={{ color: TONE_COLOR[tone] }}>
					{hold ? statusText(hold) : ""}
				</span>
			</div>
			<div
				class="relative h-3 rounded-full overflow-hidden"
				style={{ background: "var(--color-border)" }}
				aria-hidden="true"
			>
				{hold && (
					<>
						<div
							class="absolute inset-y-0"
							data-testid="meter-count-band"
							style={{
								left: pct(hold.lowKg),
								width: `calc(${pct(hold.highKg)} - ${pct(hold.lowKg)})`,
								background: edge,
							}}
						/>
						<div
							class="absolute inset-y-0 border border-(--color-highlight)"
							data-testid="meter-ok-band"
							style={{
								left: pct(hold.okLowKg),
								width: `calc(${pct(hold.okHighKg)} - ${pct(hold.okLowKg)})`,
								background: "var(--color-highlight-bg)",
							}}
						/>
						<div
							class="absolute inset-y-0 w-1 -ml-0.5 rounded-full"
							style={{ left: pct(hold.kg), background: "var(--color-text)" }}
						/>
					</>
				)}
			</div>
		</div>
	);
}
