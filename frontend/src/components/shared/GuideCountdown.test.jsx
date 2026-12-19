// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { signal } from "@preact/signals";
import { act, fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { GuideCountdown } from "./GuideCountdown.jsx";

describe("GuideCountdown", () => {
	it("shows the caption and formatted countdown", () => {
		render(
			<GuideCountdown
				remaining={signal(23)}
				durationS={30}
				caption="30s Mountain climbers"
			/>,
		);
		expect(screen.getByText("30s Mountain climbers")).toBeInTheDocument();
		expect(screen.getByText("0:23")).toBeInTheDocument();
	});

	it("shows a placeholder when nothing counts down", () => {
		render(
			<GuideCountdown
				remaining={signal(null)}
				durationS={null}
				caption="15x Pushups"
			/>,
		);
		expect(screen.getByText("-:--")).toBeInTheDocument();
		expect(screen.getByLabelText("No countdown")).toBeInTheDocument();
	});

	it("draws progress only while counting", () => {
		const { container, rerender } = render(
			<GuideCountdown remaining={signal(15)} durationS={30} caption="x" />,
		);
		const bar = container.querySelector('[aria-hidden="true"]');
		expect(bar.style.width).toBe("50%");

		rerender(
			<GuideCountdown remaining={signal(null)} durationS={null} caption="x" />,
		);
		expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
	});

	it("updates when the signal changes", () => {
		const remaining = signal(10);
		render(<GuideCountdown remaining={remaining} durationS={10} caption="x" />);
		expect(screen.getByText("0:10")).toBeInTheDocument();

		act(() => {
			remaining.value = 5;
		});
		expect(screen.getByText("0:05")).toBeInTheDocument();
		expect(screen.queryByText("0:10")).not.toBeInTheDocument();
	});

	it("is not a button without a pause handler", () => {
		render(<GuideCountdown remaining={signal(5)} durationS={10} caption="x" />);
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("toggles the guide pause when tapped", () => {
		const onTogglePause = vi.fn();
		render(
			<GuideCountdown
				remaining={signal(5)}
				durationS={10}
				caption="Crimp"
				onTogglePause={onTogglePause}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Pause guide" }));
		expect(onTogglePause).toHaveBeenCalledTimes(1);
	});

	it("labels a paused guide and offers resume", () => {
		render(
			<GuideCountdown
				remaining={signal(5)}
				durationS={10}
				caption="Crimp"
				guidePaused
				onTogglePause={() => {}}
			/>,
		);
		expect(screen.getByText("Paused · Crimp")).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Resume guide" }),
		).toHaveAttribute("aria-pressed", "true");
	});

	it("prompts to start before the guide has begun", () => {
		const onTogglePause = vi.fn();
		const { container } = render(
			<GuideCountdown
				remaining={signal(10)}
				durationS={10}
				caption="Crimp"
				ready
				guidePaused
				onTogglePause={onTogglePause}
			/>,
		);
		expect(screen.getByText("Crimp")).toBeInTheDocument();
		expect(screen.queryByText(/Paused/)).toBeNull();
		expect(screen.getByText("Tap to start")).toBeInTheDocument();
		expect(screen.queryByText("0:10")).toBeNull();
		expect(container.querySelector('[style*="width"]')).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Start guide" }));
		expect(onTogglePause).toHaveBeenCalledTimes(1);
	});
});
