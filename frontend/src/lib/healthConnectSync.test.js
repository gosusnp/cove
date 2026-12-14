// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/core", () => ({
	Capacitor: { getPlatform: () => "android" },
}));
vi.mock("./api.js", () => ({ apiFetch: vi.fn() }));
vi.mock("./healthConnect.js", () => ({
	writeExerciseSessions: vi.fn(async () => {}),
	deleteExerciseSessions: vi.fn(async () => {}),
}));

import { apiFetch } from "./api.js";
import {
	deleteExerciseSessions,
	writeExerciseSessions,
} from "./healthConnect.js";
import {
	removeFromHealthConnect,
	syncHealthConnect,
	toHealthConnectRecord,
} from "./healthConnectSync.js";

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

function session(overrides = {}) {
	return {
		id: 7,
		source: "cove",
		started_at: hoursAgo(3),
		completed_at: hoursAgo(2),
		updated_at: hoursAgo(2),
		hc_exercise_type: 81,
		...overrides,
	};
}

function respondWith(sessions) {
	apiFetch.mockResolvedValue({ ok: true, json: async () => sessions });
}

beforeEach(() => {
	localStorage.clear();
	vi.clearAllMocks();
});

describe("toHealthConnectRecord", () => {
	it("maps a completed session and versions it by updated_at", () => {
		const s = session();
		expect(toHealthConnectRecord(s)).toEqual({
			id: "7",
			startTime: new Date(s.started_at).toISOString(),
			endTime: new Date(s.completed_at).toISOString(),
			exerciseType: 81,
			version: Date.parse(s.updated_at),
		});
	});

	it("skips open sessions", () => {
		expect(toHealthConnectRecord(session({ completed_at: null }))).toBeNull();
	});

	it("skips sessions not authored in Cove", () => {
		expect(
			toHealthConnectRecord(session({ source: "health_connect" })),
		).toBeNull();
	});

	it("derives the start from duration when started_at is missing", () => {
		const s = session({ started_at: null, duration_s: 600 });
		const rec = toHealthConnectRecord(s);
		expect(Date.parse(rec.endTime) - Date.parse(rec.startTime)).toBe(600_000);
	});

	it("skips sessions without a usable range", () => {
		expect(toHealthConnectRecord(session({ started_at: null }))).toBeNull();
	});
});

describe("syncHealthConnect", () => {
	it("does nothing when sync is disabled", async () => {
		expect(await syncHealthConnect()).toBe(0);
		expect(apiFetch).not.toHaveBeenCalled();
	});

	it("defaults the first run to a 30 day window and records the sync time", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		respondWith([session()]);
		expect(await syncHealthConnect()).toBe(1);

		const since = Date.parse(
			new URL(apiFetch.mock.calls[0][0], "http://x").searchParams.get(
				"updated_since",
			),
		);
		expect(Date.now() - since).toBeGreaterThan(29.9 * 24 * 3600_000);
		expect(writeExerciseSessions).toHaveBeenCalledOnce();
		expect(localStorage.getItem("hc_last_sync_ts")).not.toBeNull();
	});

	it("re-sends a short overlap before the last sync time", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		const last = Date.now() - 3600_000;
		localStorage.setItem("hc_last_sync_ts", new Date(last).toISOString());
		respondWith([]);
		await syncHealthConnect();
		const since = Date.parse(
			new URL(apiFetch.mock.calls[0][0], "http://x").searchParams.get(
				"updated_since",
			),
		);
		expect(since).toBe(last - 5 * 60 * 1000);
	});

	it("limits a full sync to the 30 day window", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		localStorage.setItem("hc_last_sync_ts", hoursAgo(1));
		respondWith([]);
		await syncHealthConnect({ full: true });
		const since = Date.parse(
			new URL(apiFetch.mock.calls[0][0], "http://x").searchParams.get(
				"updated_since",
			),
		);
		expect(Date.now() - since).toBeGreaterThan(29.9 * 24 * 3600_000);
		expect(Date.now() - since).toBeLessThan(30.1 * 24 * 3600_000);
	});

	it("never reaches back past 30 days after a long gap", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		localStorage.setItem("hc_last_sync_ts", hoursAgo(24 * 90));
		respondWith([]);
		await syncHealthConnect();
		const since = Date.parse(
			new URL(apiFetch.mock.calls[0][0], "http://x").searchParams.get(
				"updated_since",
			),
		);
		expect(Date.now() - since).toBeLessThan(30.1 * 24 * 3600_000);
	});

	it("runs a full sync after an overlapping incremental one", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		let release;
		apiFetch.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					release = () => resolve({ ok: true, json: async () => [] });
				}),
		);
		apiFetch.mockResolvedValue({ ok: true, json: async () => [session()] });

		const incremental = syncHealthConnect();
		const full = syncHealthConnect({ full: true });
		release();
		await incremental;
		expect(await full).toBe(1);
		expect(apiFetch).toHaveBeenCalledTimes(2);
		expect(apiFetch.mock.calls[1][0]).toContain("updated_since=");
	});

	it("shares one run between overlapping incremental calls", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		respondWith([]);
		await Promise.all([syncHealthConnect(), syncHealthConnect()]);
		expect(apiFetch).toHaveBeenCalledTimes(1);
	});

	it("leaves the last sync time alone when the write fails", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		respondWith([session()]);
		writeExerciseSessions.mockRejectedValueOnce(new Error("boom"));
		await expect(syncHealthConnect()).rejects.toThrow("boom");
		expect(localStorage.getItem("hc_last_sync_ts")).toBeNull();
	});

	it("skips sessions that started more than 30 days ago", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		respondWith([
			session({
				started_at: hoursAgo(24 * 40),
				completed_at: hoursAgo(24 * 40 - 1),
			}),
		]);
		expect(await syncHealthConnect({ full: true })).toBe(0);
		expect(writeExerciseSessions).not.toHaveBeenCalled();
	});
});

describe("removeFromHealthConnect", () => {
	it("deletes by id when enabled", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		await removeFromHealthConnect(7);
		expect(deleteExerciseSessions).toHaveBeenCalledWith(["7"]);
	});

	it("does nothing when disabled", async () => {
		await removeFromHealthConnect(7);
		expect(deleteExerciseSessions).not.toHaveBeenCalled();
	});

	it("swallows failures", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		deleteExerciseSessions.mockRejectedValueOnce(new Error("boom"));
		await expect(removeFromHealthConnect(7)).resolves.toBeUndefined();
	});
});
