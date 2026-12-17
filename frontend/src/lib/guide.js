// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// Formats a countdown in seconds as M:SS, rounding partial seconds up so the
// display never shows 0:00 while time remains.
export function formatCountdown(totalSeconds) {
	const s = Math.max(0, Math.ceil(totalSeconds));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
