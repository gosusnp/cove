// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { STATE } from "../../lib/load/loadSource.js";
import { Button } from "../ui/Button.jsx";

// LoadReadout is the connection row for a load sensor: status on the left (the
// device name, "Connecting…", or the error), a Tare button on the right while
// connected. It renders nothing when disconnected. The live value lives in
// LoadMeter.
//
// The row has a fixed height so it never moves the layout when the state
// changes.
//
// Props:
//   source — a LoadSource
export function LoadReadout({ source }) {
	const state = source.state.value;
	if (state === STATE.DISCONNECTED) return null;

	const status =
		state === STATE.CONNECTING
			? "Connecting…"
			: state === STATE.ERROR
				? (source.error.value ?? "Connection failed")
				: (source.deviceName.value ?? "Connected");

	return (
		<div class="flex h-8 items-center justify-between gap-3">
			<span
				class="text-xs truncate min-w-0"
				style={{
					color:
						state === STATE.ERROR ? "var(--color-error)" : "var(--color-muted)",
				}}
			>
				{status}
			</span>
			{state === STATE.CONNECTED && (
				<Button size="sm" variant="outline" onClick={() => source.tare()}>
					Tare
				</Button>
			)}
		</div>
	);
}
