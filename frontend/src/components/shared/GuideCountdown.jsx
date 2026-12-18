// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { formatCountdown } from "../../lib/guide.js";
import { cn } from "../../lib/utils.js";
import { Button } from "../ui/Button.jsx";

// GuideCountdown is the row shown under the elapsed counter in guide mode: the
// current exercise on the left, the countdown on the right, and a progress bar
// along the bottom edge of the nearest positioned ancestor.
//
// `remaining` is a signal (seconds left, or null). Reading it here, not in the
// parent, keeps per-tick re-renders inside this component.
//
// Props:
//   remaining — signal holding seconds left, or null when nothing counts down
//   durationS — duration of the current item, or null (drives the progress bar)
//   caption   — current exercise label
//   paused    — dims the countdown while the session is paused
//   gate      — optional signal; false dims the countdown (load hold out of range)
//   guidePaused   — the guide alone is paused (the session timer keeps running)
//   onTogglePause — makes the row a button that pauses/resumes the guide
export function GuideCountdown({
	remaining,
	durationS,
	caption,
	paused,
	gate,
	guidePaused,
	onTogglePause,
}) {
	const left = remaining.value;
	const counting = left != null;
	const progress = counting && durationS ? 1 - left / durationS : 0;

	const row = (
		<>
			<span
				class="text-xs truncate min-w-0"
				style={{ color: "var(--color-muted)" }}
			>
				{guidePaused ? `Paused · ${caption}` : caption}
			</span>
			<output
				class="shrink-0 text-4xl font-bold tabular-nums leading-none"
				style={{
					color: "var(--color-text)",
					opacity: !counting
						? 0.25
						: paused || guidePaused || gate?.value === false
							? 0.4
							: 1,
					transition: "opacity 0.15s ease-out",
				}}
				aria-label={
					counting ? `Countdown ${formatCountdown(left)}` : "No countdown"
				}
			>
				{counting ? formatCountdown(left) : "-:--"}
			</output>
		</>
	);
	const rowClass = "flex items-end justify-between gap-4";

	return (
		<>
			{onTogglePause ? (
				<Button
					variant="unstyled"
					class={cn("w-full", rowClass)}
					aria-label={guidePaused ? "Resume guide" : "Pause guide"}
					aria-pressed={!!guidePaused}
					onClick={onTogglePause}
				>
					{row}
				</Button>
			) : (
				<div class={rowClass}>{row}</div>
			)}

			{counting && (
				<div
					class="absolute bottom-0 left-0 h-1"
					style={{
						width: `${Math.min(1, Math.max(0, progress)) * 100}%`,
						background: "var(--color-accent)",
						opacity: 0.6,
						transition: "width 0.25s linear",
					}}
					aria-hidden="true"
				/>
			)}
		</>
	);
}
