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
	readExerciseSessions: vi.fn(),
}));

import { apiFetch } from "./api.js";
import {
	deleteExerciseSessions,
	readExerciseSessions,
	writeExerciseSessions,
} from "./healthConnect.js";
import {
	getLastHealthConnectSync,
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

describe("applying session deletions", () => {
	const stub = (id) => ({
		id,
		deleted: true,
		deleted_at: hoursAgo(1),
	});

	beforeEach(() => {
		localStorage.setItem("hc_sync_enabled", "true");
	});

	it("asks for tombstones on incremental and full syncs", async () => {
		respondWith([]);
		await syncHealthConnect();
		await syncHealthConnect({ full: true });
		for (const [url] of apiFetch.mock.calls) {
			expect(url).toContain("include_deleted=true");
			expect(url).toContain("updated_since=");
		}
	});

	it("routes stubs to delete and live sessions to write", async () => {
		respondWith([session({ id: 7 }), stub(9)]);
		expect(await syncHealthConnect()).toBe(2);
		expect(writeExerciseSessions).toHaveBeenCalledWith([
			expect.objectContaining({ id: "7" }),
		]);
		expect(deleteExerciseSessions).toHaveBeenCalledWith(["9"]);
	});

	it("deletes when the response has only stubs", async () => {
		respondWith([stub(3), stub(4)]);
		expect(await syncHealthConnect()).toBe(2);
		expect(writeExerciseSessions).not.toHaveBeenCalled();
		expect(deleteExerciseSessions).toHaveBeenCalledWith(["3", "4"]);
	});

	it("batches deletes", async () => {
		respondWith(Array.from({ length: 250 }, (_, i) => stub(i + 1)));
		await syncHealthConnect();
		expect(
			deleteExerciseSessions.mock.calls.map(([ids]) => ids.length),
		).toEqual([100, 100, 50]);
	});

	it("does not call delete when there are no stubs", async () => {
		respondWith([session()]);
		await syncHealthConnect();
		expect(deleteExerciseSessions).not.toHaveBeenCalled();
	});

	it("leaves the last sync time alone when a delete fails", async () => {
		respondWith([stub(3)]);
		deleteExerciseSessions.mockRejectedValueOnce(new Error("boom"));
		await expect(syncHealthConnect()).rejects.toThrow("boom");
		expect(localStorage.getItem("hc_last_sync_ts")).toBeNull();
	});

	it("does not treat a stub as a session to write", async () => {
		respondWith([stub(3)]);
		await syncHealthConnect();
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

describe("importing from Health Connect", () => {
	const DAY = 24 * 3600_000;
	const OWN = "dev.pgnd.cove";

	const hcRecord = (overrides = {}) => ({
		id: "hc-1",
		clientRecordId: null,
		packageName: "com.withings.wiscale2",
		exerciseType: 51,
		startTime: hoursAgo(5),
		endTime: hoursAgo(4),
		...overrides,
	});
	const imported = (overrides = {}) => ({
		id: 40,
		source: "health_connect",
		health_connect_id: "hc-1",
		started_at: hoursAgo(5),
		completed_at: hoursAgo(4),
		...overrides,
	});

	// Routes apiFetch: sessions is the list response; others record writes.
	function setup({ sessions = [], deleteStatus = 204, patchOk = true } = {}) {
		apiFetch.mockImplementation(async (_url, opts = {}) => {
			if (opts.method === "PATCH")
				return { ok: patchOk, status: patchOk ? 200 : 500 };
			if (opts.method === "DELETE") {
				return { ok: deleteStatus < 300, status: deleteStatus };
			}
			return { ok: true, json: async () => sessions };
		});
	}
	const calls = (method) =>
		apiFetch.mock.calls.filter(([, o]) => o?.method === method);

	beforeEach(() => {
		localStorage.setItem("hc_import_enabled", "true");
		readExerciseSessions.mockResolvedValue({ ownPackage: OWN, records: [] });
		setup();
	});

	it("does nothing when neither direction is enabled", async () => {
		localStorage.clear();
		expect(await syncHealthConnect()).toBe(0);
		expect(readExerciseSessions).not.toHaveBeenCalled();
	});

	it("reads the 30 day window and upserts other apps' sessions", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord()],
		});
		const before = Date.now();
		expect(await syncHealthConnect()).toBe(1);

		const since = Date.parse(readExerciseSessions.mock.calls[0][0]);
		expect(before - since).toBeGreaterThanOrEqual(30 * DAY - 5000);
		expect(before - since).toBeLessThanOrEqual(30 * DAY + 5000);

		const [[url, opts]] = calls("PATCH");
		expect(url).toBe("/api/sessions/health-connect/hc-1");
		expect(JSON.parse(opts.body)).toMatchObject({
			hc_exercise_type: 51,
			source_activity: "EXERCISE_TYPE_51",
			duration_s: 3600,
		});
		expect(localStorage.getItem("hc_last_import_ts")).not.toBeNull();
	});

	it("skips Cove's own records by package name and by clientRecordId", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [
				hcRecord({ id: "a", packageName: OWN }),
				hcRecord({ id: "b", clientRecordId: "cove-12" }),
				hcRecord({ id: "c" }),
			],
		});
		await syncHealthConnect();
		expect(calls("PATCH").map(([u]) => u)).toEqual([
			"/api/sessions/health-connect/c",
		]);
	});

	it("leaves records alone when Cove already has the same times", async () => {
		const rec = hcRecord();
		readExerciseSessions.mockResolvedValue({ ownPackage: OWN, records: [rec] });
		setup({
			sessions: [
				imported({ started_at: rec.startTime, completed_at: rec.endTime }),
			],
		});
		expect(await syncHealthConnect()).toBe(0);
		expect(calls("PATCH")).toHaveLength(0);
	});

	it("re-imports a record whose times changed in Health Connect", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord({ endTime: hoursAgo(3) })],
		});
		setup({ sessions: [imported()] });
		await syncHealthConnect();
		expect(calls("PATCH")).toHaveLength(1);
	});

	it("deletes imported sessions that are gone from Health Connect", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord({ id: "hc-keep" })],
		});
		setup({
			sessions: [
				imported({ id: 1, health_connect_id: "hc-gone" }),
				imported({ id: 2, health_connect_id: "hc-keep" }),
			],
		});
		await syncHealthConnect();
		expect(calls("DELETE").map(([u]) => u)).toEqual([
			"/api/sessions/health-connect/hc-gone",
		]);
	});

	it("never deletes Cove-authored sessions", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord({ id: "hc-other" })],
		});
		setup({
			sessions: [
				session({ id: 3, health_connect_id: "hc-linked", source: "cove" }),
			],
		});
		await syncHealthConnect();
		expect(calls("DELETE")).toHaveLength(0);
	});

	it("keeps imported sessions near the edge of the read window", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord({ id: "hc-other" })],
		});
		setup({
			sessions: [
				imported({
					health_connect_id: "hc-old",
					started_at: new Date(Date.now() - 29.5 * DAY).toISOString(),
				}),
			],
		});
		await syncHealthConnect();
		expect(calls("DELETE")).toHaveLength(0);
	});

	it("deletes nothing when Health Connect returns no records", async () => {
		setup({ sessions: [imported()] });
		await syncHealthConnect();
		expect(calls("DELETE")).toHaveLength(0);
	});

	it("skips the whole pass when the installed app cannot read", async () => {
		readExerciseSessions.mockResolvedValue(null);
		setup({ sessions: [imported()] });
		expect(await syncHealthConnect()).toBe(0);
		expect(apiFetch).not.toHaveBeenCalled();
		expect(localStorage.getItem("hc_last_import_ts")).toBeNull();
	});

	it("treats a 404 on delete as already gone", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord({ id: "hc-other" })],
		});
		setup({
			sessions: [imported({ health_connect_id: "hc-gone" })],
			deleteStatus: 404,
		});
		// One new record imported plus the 404 delete, which still counts as gone.
		await expect(syncHealthConnect()).resolves.toBe(2);
	});

	it("fails and leaves the import time untouched when an upsert fails", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord()],
		});
		setup({ patchOk: false });
		await expect(syncHealthConnect()).rejects.toThrow();
		expect(localStorage.getItem("hc_last_import_ts")).toBeNull();
	});

	it("finishes the pass when one record fails, then reports it", async () => {
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord({ id: "bad" }), hcRecord({ id: "good" })],
		});
		apiFetch.mockImplementation(async (url, opts = {}) => {
			if (opts.method === "PATCH") {
				return url.endsWith("/bad")
					? { ok: false, status: 400 }
					: { ok: true, status: 200 };
			}
			if (opts.method === "DELETE") return { ok: true, status: 204 };
			return {
				ok: true,
				json: async () => [imported({ health_connect_id: "hc-gone" })],
			};
		});
		await expect(syncHealthConnect()).rejects.toThrow(
			"1 session(s) failed to sync",
		);
		expect(calls("PATCH")).toHaveLength(2);
		expect(calls("DELETE")).toHaveLength(1);
		expect(localStorage.getItem("hc_last_import_ts")).toBeNull();
	});

	it("still imports when the write direction fails", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		writeExerciseSessions.mockRejectedValueOnce(new Error("write failed"));
		readExerciseSessions.mockResolvedValue({
			ownPackage: OWN,
			records: [hcRecord()],
		});
		apiFetch.mockImplementation(async (_url, opts = {}) => {
			if (opts.method === "PATCH") return { ok: true, status: 200 };
			return { ok: true, json: async () => [session()] };
		});
		await expect(syncHealthConnect()).rejects.toThrow("write failed");
		expect(calls("PATCH")).toHaveLength(1);
		expect(localStorage.getItem("hc_last_sync_ts")).toBeNull();
	});

	it("keeps the write watermark separate from the import time", async () => {
		localStorage.setItem("hc_sync_enabled", "true");
		const old = new Date(Date.now() - 3600_000).toISOString();
		localStorage.setItem("hc_last_sync_ts", old);
		localStorage.setItem("hc_last_import_ts", new Date().toISOString());
		respondWith([]);
		await syncHealthConnect();
		// The write pass resumed from its own timestamp, not the newer import one.
		const url = apiFetch.mock.calls[0][0];
		const since = Date.parse(
			new URL(url, "http://x").searchParams.get("updated_since"),
		);
		expect(since).toBeLessThan(Date.parse(old));
		expect(getLastHealthConnectSync()).not.toBe(old);
	});
});
