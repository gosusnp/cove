// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { signal } from "@preact/signals";
import { act, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeLoadSource } from "../../lib/load/fakeLoadSource.js";
import { HoldTracker } from "../../lib/load/hold.js";
import { LoadMeter } from "./LoadMeter.jsx";

function holdSnap(kg, { started = false } = {}) {
	const t = new HoldTracker({ targetKg: 20, durationS: 5 });
	if (started) t.update(20, 0);
	t.update(kg, 10);
	return signal(t.snapshot());
}

async function connected() {
	const src = new FakeLoadSource();
	await src.connect();
	return src;
}

describe("LoadMeter", () => {
	beforeEach(() => {
		vi.useFakeTimers({
			toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
		});
	});
	afterEach(() => vi.useRealTimers());

	it("renders nothing when disconnected", () => {
		const { container } = render(
			<LoadMeter
				source={new FakeLoadSource()}
				snapshot={signal(null)}
				unit="kg"
			/>,
		);
		expect(container).toBeEmptyDOMElement();
	});

	it("shows only the live value when no hold is active", async () => {
		const src = await connected();
		render(<LoadMeter source={src} snapshot={signal(null)} unit="kg" />);
		expect(screen.getByLabelText("Live load — kg")).toBeInTheDocument();
		await act(async () => {
			src.push(12.5);
			vi.advanceTimersByTime(100);
		});
		expect(screen.getByLabelText("Live load 12.50 kg")).toBeInTheDocument();
		expect(screen.queryByText("Pull harder")).toBeNull();
	});

	it("converts the live value to the viewer's unit", async () => {
		const src = await connected();
		render(<LoadMeter source={src} snapshot={signal(null)} unit="lb" />);
		await act(async () => {
			src.push(10);
			vi.advanceTimersByTime(100);
		});
		expect(screen.getByLabelText("Live load 22.00 lb")).toBeInTheDocument();
	});

	it("tells the user to pull harder when under the target", async () => {
		const src = await connected();
		render(<LoadMeter source={src} snapshot={holdSnap(10)} unit="kg" />);
		expect(screen.getByText("Pull harder")).toBeInTheDocument();
		expect(screen.getByLabelText("Live load 10.00 kg")).toBeInTheDocument();
		expect(screen.getByText(/\/ 20\.00/)).toBeInTheDocument();
	});

	it("says in range inside the band", async () => {
		const src = await connected();
		render(<LoadMeter source={src} snapshot={holdSnap(21)} unit="kg" />);
		expect(screen.getByText("In range")).toBeInTheDocument();
	});

	it("tells the user to ease off when over", async () => {
		const src = await connected();
		render(<LoadMeter source={src} snapshot={holdSnap(30)} unit="kg" />);
		expect(screen.getByText("Ease off")).toBeInTheDocument();
	});

	it("asks for a little less in the high zone", async () => {
		const src = await connected();
		render(<LoadMeter source={src} snapshot={holdSnap(24)} unit="kg" />);
		expect(screen.getByText("Ease off a little")).toBeInTheDocument();
	});

	it("asks for a little more in the low zone only once holding", async () => {
		const src = await connected();
		const { unmount } = render(
			<LoadMeter source={src} snapshot={holdSnap(19.5)} unit="kg" />,
		);
		expect(screen.getByText("Pull harder")).toBeInTheDocument();
		unmount();
		render(
			<LoadMeter
				source={src}
				snapshot={holdSnap(19.5, { started: true })}
				unit="kg"
			/>,
		);
		expect(screen.getByText("Pull a little harder")).toBeInTheDocument();
	});

	it("draws the ideal band inside the counting band", async () => {
		const src = await connected();
		render(<LoadMeter source={src} snapshot={holdSnap(21)} unit="kg" />);
		expect(screen.getByTestId("meter-count-band")).toBeInTheDocument();
		expect(screen.getByTestId("meter-ok-band")).toBeInTheDocument();
	});
});
