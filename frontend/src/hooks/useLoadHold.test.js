// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeLoadSource } from "../lib/load/fakeLoadSource.js";
import { HOLD_PHASE, ZONE } from "../lib/load/hold.js";
import { useLoadHold } from "./useLoadHold.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(overrides = {}) {
	const source = new FakeLoadSource();
	const onReleased = vi.fn();
	const props = {
		source,
		active: true,
		running: true,
		itemKey: "0-0-0",
		targetKg: 20,
		durationS: 2,
		...overrides,
	};
	const hook = renderHook((p) => useLoadHold({ ...p, onReleased }), {
		initialProps: props,
	});
	let t = 0;
	// Streams a constant load for ms at 100 Hz.
	const hold = (kg, ms) =>
		act(() => {
			for (let i = 0; i < ms / 10; i++) {
				source.push(kg, t);
				t += 10;
				// Samples publish at ~15 Hz of wall time, so let the clock run.
				vi.advanceTimersByTime(10);
			}
		});
	return { ...hook, source, onReleased, hold };
}

describe("useLoadHold", () => {
	it("is idle when inactive", () => {
		const { result } = setup({ active: false });
		expect(result.current.snapshot.value).toBeNull();
		expect(result.current.remaining.value).toBeNull();
	});

	it("starts at the full duration, out of range", () => {
		const { result } = setup();
		expect(result.current.remaining.value).toBe(2);
		expect(result.current.gate.value).toBe(false);
	});

	it("counts down only while in range", () => {
		const { result, hold } = setup({ durationS: 10 });
		hold(5, 500); // under: nothing counts
		expect(result.current.snapshot.value.zone).toBe(ZONE.UNDER);
		expect(result.current.remaining.value).toBe(10);
		hold(20, 1500);
		expect(result.current.snapshot.value.zone).toBe(ZONE.IN);
		expect(result.current.gate.value).toBe(true);
		expect(result.current.remaining.value).toBeLessThan(9);
	});

	it("keeps the gate open in the low zone only once the hold has started", () => {
		const { result, hold } = setup({ durationS: 10 });
		hold(19.5, 500); // low, but not started yet
		expect(result.current.snapshot.value.zone).toBe(ZONE.LOW);
		expect(result.current.gate.value).toBe(false);
		expect(result.current.remaining.value).toBe(10);
		hold(20, 500); // start the hold
		expect(result.current.gate.value).toBe(true);
		hold(19.5, 500); // sag into the low zone
		expect(result.current.snapshot.value.zone).toBe(ZONE.LOW);
		expect(result.current.gate.value).toBe(true);
		const remaining = result.current.remaining.value;
		hold(19.5, 500);
		expect(result.current.remaining.value).toBeLessThan(remaining);
		hold(10, 500); // under the band
		expect(result.current.gate.value).toBe(false);
	});

	it("does not call onReleased until the hold is complete and released", () => {
		const { result, hold, onReleased } = setup();
		hold(20, 1000);
		hold(0, 1000); // let go early
		expect(onReleased).not.toHaveBeenCalled();
		hold(20, 1500); // earn the rest
		expect(result.current.snapshot.value.phase).toBe(HOLD_PHASE.DONE);
		expect(onReleased).not.toHaveBeenCalled();
		hold(0, 600);
		expect(onReleased).toHaveBeenCalledTimes(1);
		expect(onReleased).toHaveBeenCalledWith("0-0-0");
		hold(0, 600);
		expect(onReleased).toHaveBeenCalledTimes(1);
	});

	it("does not count while the session is paused", () => {
		const { result, hold, rerender, source } = setup({ durationS: 10 });
		rerender({
			source,
			active: true,
			running: false,
			itemKey: "0-0-0",
			targetKg: 20,
			durationS: 10,
		});
		hold(20, 2000);
		expect(result.current.remaining.value).toBe(10);
	});

	it("restarts for a new item", () => {
		const { result, hold, rerender, source } = setup({ durationS: 10 });
		hold(20, 1500);
		expect(result.current.remaining.value).toBeLessThan(9);
		rerender({
			source,
			active: true,
			running: true,
			itemKey: "0-0-1",
			targetKg: 15,
			durationS: 4,
		});
		expect(result.current.remaining.value).toBe(4);
		expect(result.current.snapshot.value.phase).toBe(HOLD_PHASE.WAITING);
	});
});
