// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { act, fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { FakeLoadSource } from "../../lib/load/fakeLoadSource.js";
import { LoadReadout } from "./LoadReadout.jsx";

describe("LoadReadout", () => {
	it("renders nothing when disconnected", () => {
		const { container } = render(<LoadReadout source={new FakeLoadSource()} />);
		expect(container).toBeEmptyDOMElement();
	});

	it("shows the device name and a Tare button once connected", async () => {
		const src = new FakeLoadSource();
		render(<LoadReadout source={src} />);
		await act(async () => {
			await src.connect();
		});
		expect(screen.getByText("Fake Progressor")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Tare" })).toBeInTheDocument();
	});

	it("tares through the source", async () => {
		const src = new FakeLoadSource();
		render(<LoadReadout source={src} />);
		await act(async () => {
			await src.connect();
		});
		fireEvent.click(screen.getByRole("button", { name: "Tare" }));
		expect(src.tareCalls).toBe(1);
	});

	it("shows an error without a Tare button", async () => {
		const src = new FakeLoadSource();
		src.failConnect = "Bluetooth permission was denied.";
		render(<LoadReadout source={src} />);
		await act(async () => {
			await src.connect();
		});
		expect(
			screen.getByText("Bluetooth permission was denied."),
		).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Tare" })).toBeNull();
	});

	it("does not clip a long error", async () => {
		const src = new FakeLoadSource();
		src.failConnect = "Couldn't connect to the Progressor (notifications: x).";
		render(<LoadReadout source={src} />);
		await act(async () => {
			await src.connect();
		});
		expect(screen.getByText(/notifications: x/)).not.toHaveClass("truncate");
	});
});
