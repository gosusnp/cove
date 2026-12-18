// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { BleClient } from "@capacitor-community/bluetooth-le";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATE } from "./loadSource.js";
import { TindeqLoadSource } from "./tindeqLoadSource.js";
import {
	CMD,
	CONTROL_UUID,
	DATA_UUID,
	SERVICE_UUID,
} from "./tindeqProtocol.js";

function weightPacket(kg, t) {
	const b = new DataView(new ArrayBuffer(10));
	b.setUint8(0, 1);
	b.setUint8(1, 8);
	b.setFloat32(2, kg, true);
	b.setUint32(6, t, true);
	return b;
}

describe("TindeqLoadSource", () => {
	let onNotify;
	let onLost;

	beforeEach(() => {
		onNotify = null;
		onLost = null;
		vi.spyOn(BleClient, "initialize").mockResolvedValue();
		vi.spyOn(BleClient, "requestDevice").mockResolvedValue({
			deviceId: "d1",
			name: "Progressor_1",
		});
		vi.spyOn(BleClient, "connect").mockImplementation(async (_id, cb) => {
			onLost = cb;
		});
		vi.spyOn(BleClient, "startNotifications").mockImplementation(
			async (_id, _s, _c, cb) => {
				onNotify = cb;
			},
		);
		vi.spyOn(BleClient, "stopNotifications").mockResolvedValue();
		vi.spyOn(BleClient, "disconnect").mockResolvedValue();
		vi.spyOn(BleClient, "write").mockResolvedValue();
	});
	afterEach(() => vi.restoreAllMocks());

	it("connects, subscribes and starts the weight stream", async () => {
		const src = new TindeqLoadSource();
		await src.connect();
		expect(src.state.value).toBe(STATE.CONNECTED);
		expect(src.deviceName.value).toBe("Progressor_1");
		expect(BleClient.startNotifications).toHaveBeenCalledWith(
			"d1",
			SERVICE_UUID,
			DATA_UUID,
			expect.any(Function),
		);
		const [, , char, data] = BleClient.write.mock.calls[0];
		expect(char).toBe(CONTROL_UUID);
		expect(data.getUint8(0)).toBe(CMD.START_WEIGHT);
	});

	it("emits decoded samples to subscribers and the buffer", async () => {
		const src = new TindeqLoadSource();
		await src.connect();
		const seen = [];
		src.subscribe((s) => seen.push(s.kg));
		onNotify(weightPacket(20, 5000));
		expect(seen).toEqual([20]);
		expect(src.buffer.latest()).toEqual({ kg: 20, tMs: 5 });
	});

	it("tare zeroes later samples against the recent average", async () => {
		const src = new TindeqLoadSource();
		await src.connect();
		onNotify(weightPacket(-0.03, 1000));
		onNotify(weightPacket(-0.03, 100000));
		await src.tare();
		expect(src.buffer.latest()).toBeNull();
		onNotify(weightPacket(-0.03, 200000));
		expect(src.buffer.latest().kg).toBeCloseTo(0, 5);
		onNotify(weightPacket(9.97, 300000));
		expect(src.buffer.latest().kg).toBeCloseTo(10, 5);
	});

	it("taring twice accumulates and a reconnect resets", async () => {
		const src = new TindeqLoadSource();
		await src.connect();
		onNotify(weightPacket(2, 1000));
		await src.tare();
		onNotify(weightPacket(3, 2000));
		await src.tare();
		onNotify(weightPacket(3, 3000));
		expect(src.buffer.latest().kg).toBeCloseTo(0, 5);
		await src.disconnect();
		await src.connect();
		onNotify(weightPacket(3, 4000));
		expect(src.buffer.latest().kg).toBeCloseTo(3, 5);
	});

	it("treats closing the picker as a quiet cancel", async () => {
		BleClient.requestDevice.mockRejectedValue(new Error("User cancelled"));
		const src = new TindeqLoadSource();
		await src.connect();
		expect(src.state.value).toBe(STATE.DISCONNECTED);
		expect(src.error.value).toBeNull();
	});

	it("reports a failed connect", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		BleClient.connect.mockRejectedValue(new Error("gatt failure"));
		const src = new TindeqLoadSource();
		await src.connect();
		expect(src.state.value).toBe(STATE.ERROR);
		expect(src.error.value).toMatch(/couldn't connect/i);
		expect(src.error.value).toContain("connect: gatt failure");
	});

	it("explains a missing native plugin", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		BleClient.initialize.mockRejectedValue(
			new Error('"BluetoothLe" plugin is not implemented on android'),
		);
		const src = new TindeqLoadSource();
		await src.connect();
		expect(src.state.value).toBe(STATE.ERROR);
		expect(src.error.value).toMatch(/rebuild the android app/i);
	});

	it("logs the failing step and the device's services", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		BleClient.startNotifications.mockRejectedValue({
			message: "Characteristic not found.",
		});
		vi.spyOn(BleClient, "getServices").mockResolvedValue([
			{ uuid: "svc-1", characteristics: [{ uuid: "char-1" }] },
			{ uuid: SERVICE_UUID, characteristics: [] },
		]);
		const src = new TindeqLoadSource();
		await src.connect();
		expect(src.state.value).toBe(STATE.ERROR);
		expect(src.error.value).toMatch(/expected bluetooth service/i);
		const lines = log.mock.calls.map((c) => c.join(" "));
		expect(lines.some((l) => l.includes("failed at notifications"))).toBe(true);
		expect(lines.some((l) => l.includes("svc-1") && l.includes("char-1"))).toBe(
			true,
		);
	});

	it("rediscovers services when the first list is empty", async () => {
		vi.useFakeTimers();
		vi.spyOn(BleClient, "getServices")
			.mockResolvedValueOnce([])
			.mockResolvedValue([{ uuid: SERVICE_UUID, characteristics: [] }]);
		const discover = vi
			.spyOn(BleClient, "discoverServices")
			.mockResolvedValue();
		const src = new TindeqLoadSource();
		const connecting = src.connect();
		await vi.runAllTimersAsync();
		await connecting;
		vi.useRealTimers();
		expect(discover).toHaveBeenCalledTimes(1);
		expect(src.state.value).toBe(STATE.CONNECTED);
	});

	it("fails clearly when the service never appears", async () => {
		vi.useFakeTimers();
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(BleClient, "getServices").mockResolvedValue([]);
		const discover = vi
			.spyOn(BleClient, "discoverServices")
			.mockResolvedValue();
		const src = new TindeqLoadSource();
		const connecting = src.connect();
		await vi.runAllTimersAsync();
		await connecting;
		vi.useRealTimers();
		expect(discover).toHaveBeenCalledTimes(2);
		expect(src.state.value).toBe(STATE.ERROR);
		expect(src.error.value).toMatch(/expected bluetooth service/i);
		expect(BleClient.startNotifications).not.toHaveBeenCalled();
	});

	it("skips the service check where services cannot be listed", async () => {
		vi.spyOn(BleClient, "getServices").mockRejectedValue(new Error("nope"));
		const src = new TindeqLoadSource();
		await src.connect();
		expect(src.state.value).toBe(STATE.CONNECTED);
	});

	it("flags an unexpected link loss but not a requested disconnect", async () => {
		const src = new TindeqLoadSource();
		await src.connect();
		onLost();
		expect(src.state.value).toBe(STATE.ERROR);
		expect(src.error.value).toBe("Connection lost");

		const src2 = new TindeqLoadSource();
		await src2.connect();
		await src2.disconnect();
		onLost();
		expect(src2.state.value).toBe(STATE.DISCONNECTED);
	});

	describe("disconnect during connect", () => {
		function deferred() {
			let resolve;
			let reject;
			const promise = new Promise((res, rej) => {
				resolve = res;
				reject = rej;
			});
			return { promise, resolve, reject };
		}

		it("does not connect if disconnected while the picker is open", async () => {
			const picker = deferred();
			BleClient.requestDevice.mockReturnValue(picker.promise);
			const src = new TindeqLoadSource();
			const connecting = src.connect();
			await vi.waitFor(() =>
				expect(BleClient.requestDevice).toHaveBeenCalled(),
			);
			await src.disconnect();
			expect(src.state.value).toBe(STATE.DISCONNECTED);

			picker.resolve({ deviceId: "d1", name: "Progressor_1" });
			await connecting;
			expect(src.state.value).toBe(STATE.DISCONNECTED);
			expect(BleClient.connect).not.toHaveBeenCalled();
		});

		it("tears down a link that finishes after disconnect", async () => {
			const link = deferred();
			BleClient.connect.mockReturnValue(link.promise);
			const src = new TindeqLoadSource();
			const connecting = src.connect();
			await vi.waitFor(() => expect(BleClient.connect).toHaveBeenCalled());
			await src.disconnect();

			link.resolve();
			await connecting;
			expect(src.state.value).toBe(STATE.DISCONNECTED);
			expect(BleClient.startNotifications).not.toHaveBeenCalled();
			expect(BleClient.disconnect).toHaveBeenCalledWith("d1");
		});

		it("ignores a failure that arrives after disconnect", async () => {
			const picker = deferred();
			BleClient.requestDevice.mockReturnValue(picker.promise);
			const src = new TindeqLoadSource();
			const connecting = src.connect();
			await vi.waitFor(() =>
				expect(BleClient.requestDevice).toHaveBeenCalled(),
			);
			await src.disconnect();

			picker.reject(new Error("gatt failure"));
			await connecting;
			expect(src.state.value).toBe(STATE.DISCONNECTED);
			expect(src.error.value).toBeNull();
		});

		it("does not tear down a newer connection to the same device", async () => {
			const firstLink = deferred();
			BleClient.connect
				.mockReturnValueOnce(firstLink.promise)
				.mockResolvedValue();
			const src = new TindeqLoadSource();
			const first = src.connect();
			await vi.waitFor(() =>
				expect(BleClient.connect).toHaveBeenCalledTimes(1),
			);
			await src.disconnect();
			await src.connect(); // same device id again
			expect(src.state.value).toBe(STATE.CONNECTED);
			BleClient.disconnect.mockClear();
			BleClient.stopNotifications.mockClear();

			firstLink.resolve();
			await first;
			expect(src.state.value).toBe(STATE.CONNECTED);
			expect(BleClient.disconnect).not.toHaveBeenCalled();
			expect(BleClient.stopNotifications).not.toHaveBeenCalled();
		});

		it("ignores a late link-lost callback from a replaced connection", async () => {
			const src = new TindeqLoadSource();
			await src.connect();
			const oldLost = onLost;
			await src.disconnect();
			await src.connect();
			oldLost();
			expect(src.state.value).toBe(STATE.CONNECTED);
		});
	});
});
