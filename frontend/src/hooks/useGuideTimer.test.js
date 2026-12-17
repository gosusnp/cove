// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGuideTimer } from "./useGuideTimer.js";

const base = {
	enabled: true,
	running: true,
	cursorKey: "0-0-0",
	durationS: 10,
};

function setup(overrides = {}) {
	const onComplete = vi.fn();
	const hook = renderHook((props) => useGuideTimer({ ...props, onComplete }), {
		initialProps: { ...base, ...overrides },
	});
	return { ...hook, onComplete };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useGuideTimer", () => {
	it("starts at the item duration", () => {
		const { result } = setup();
		expect(result.current.remaining.value).toBe(10);
		expect(result.current.durationS).toBe(10);
	});

	it("counts down with the clock", () => {
		const { result } = setup();
		act(() => vi.advanceTimersByTime(4000));
		expect(result.current.remaining.value).toBeCloseTo(6, 0);
	});

	it("calls onComplete once at zero with the cursor key", () => {
		const { onComplete } = setup({ durationS: 3 });
		act(() => vi.advanceTimersByTime(3500));
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(onComplete).toHaveBeenCalledWith("0-0-0");
		act(() => vi.advanceTimersByTime(5000));
		expect(onComplete).toHaveBeenCalledTimes(1);
	});

	it("holds while paused and continues on resume", () => {
		const { result, rerender, onComplete } = setup({ durationS: 10 });
		act(() => vi.advanceTimersByTime(4000));
		rerender({ ...base, running: false, durationS: 10 });
		const held = result.current.remaining.value;
		act(() => vi.advanceTimersByTime(20000));
		expect(result.current.remaining.value).toBe(held);
		expect(onComplete).not.toHaveBeenCalled();

		rerender({ ...base, running: true, durationS: 10 });
		act(() => vi.advanceTimersByTime(held * 1000 + 500));
		expect(onComplete).toHaveBeenCalledTimes(1);
	});

	it("restarts at full duration when guide is turned off and on", () => {
		const { result, rerender } = setup();
		act(() => vi.advanceTimersByTime(6000));
		expect(result.current.remaining.value).toBeCloseTo(4, 0);

		rerender({ ...base, enabled: false });
		expect(result.current.remaining.value).toBeNull();

		rerender({ ...base, enabled: true });
		expect(result.current.remaining.value).toBe(10);
	});

	it("restarts when the cursor moves", () => {
		const { result, rerender } = setup();
		act(() => vi.advanceTimersByTime(6000));
		rerender({ ...base, cursorKey: "0-0-1", durationS: 20 });
		expect(result.current.remaining.value).toBe(20);
	});

	it("has nothing to count for a rep item", () => {
		const { result, onComplete } = setup({ durationS: null });
		expect(result.current.remaining.value).toBeNull();
		expect(result.current.durationS).toBeNull();
		act(() => vi.advanceTimersByTime(60000));
		expect(onComplete).not.toHaveBeenCalled();
	});

	it("does nothing when guide mode is off", () => {
		const { result, onComplete } = setup({ enabled: false, durationS: 2 });
		expect(result.current.remaining.value).toBeNull();
		act(() => vi.advanceTimersByTime(5000));
		expect(onComplete).not.toHaveBeenCalled();
	});

	it("does nothing when there is no cursor", () => {
		const { result } = setup({ cursorKey: null });
		expect(result.current.remaining.value).toBeNull();
	});

	it("starts held when mounted while paused", () => {
		const { result, onComplete } = setup({ running: false, durationS: 2 });
		expect(result.current.remaining.value).toBe(2);
		act(() => vi.advanceTimersByTime(10000));
		expect(result.current.remaining.value).toBe(2);
		expect(onComplete).not.toHaveBeenCalled();
	});
});
