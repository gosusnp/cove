// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { Capacitor } from "@capacitor/core";
import { apiFetch } from "./api.js";
import {
	deleteExerciseSessions,
	readExerciseSessions,
	writeExerciseSessions,
} from "./healthConnect.js";

const ENABLED_KEY = "hc_sync_enabled";
const LAST_SYNC_KEY = "hc_last_sync_ts";
const IMPORT_ENABLED_KEY = "hc_import_enabled";
const LAST_IMPORT_KEY = "hc_last_import_ts";

// Prefix of the clientRecordId on records Cove wrote to Health Connect.
const COVE_RECORD_PREFIX = "cove-";
const DAY_MS = 24 * 60 * 60 * 1000;
const IMPORT_CONCURRENCY = 5;

// Only sessions that started within 30 days of now are written, matching
// Health Connect's 30 day read cap. It bounds the first run, edits to old
// sessions, and "Sync history".
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

// The last-sync time comes from the phone's clock while the server filters on
// its own updated_at. Re-send a little extra so a fast phone clock cannot skip
// recent edits; upserts are idempotent, so overlap is harmless.
const OVERLAP_MS = 5 * 60 * 1000;
const BATCH_SIZE = 100;

let inFlight = null;
let inFlightFull = false;

export function isHealthConnectSyncEnabled() {
	return (
		Capacitor.getPlatform() === "android" &&
		localStorage.getItem(ENABLED_KEY) === "true"
	);
}

export function isHealthConnectImportEnabled() {
	return (
		Capacitor.getPlatform() === "android" &&
		localStorage.getItem(IMPORT_ENABLED_KEY) === "true"
	);
}

// The most recent successful pass in either direction, for display.
export function getLastHealthConnectSync() {
	const times = [LAST_SYNC_KEY, LAST_IMPORT_KEY]
		.map((k) => localStorage.getItem(k))
		.filter((v) => !Number.isNaN(Date.parse(v ?? "")));
	if (times.length === 0) return null;
	return times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
}

export function clearLastHealthConnectSync() {
	localStorage.removeItem(LAST_SYNC_KEY);
}

export function clearLastHealthConnectImport() {
	localStorage.removeItem(LAST_IMPORT_KEY);
}

// Converts a Cove session to a Health Connect record, or null if it should not
// be synced: still open, not authored in Cove, or missing a usable time range.
export function toHealthConnectRecord(s) {
	if (s.source !== "cove" || !s.completed_at) return null;
	const end = Date.parse(s.completed_at);
	let start = s.started_at ? Date.parse(s.started_at) : NaN;
	if (Number.isNaN(start) && s.duration_s) start = end - s.duration_s * 1000;
	if (Number.isNaN(end) || Number.isNaN(start) || end <= start) return null;
	return {
		id: String(s.id),
		startTime: new Date(start).toISOString(),
		endTime: new Date(end).toISOString(),
		exerciseType: s.hc_exercise_type ?? 0,
		// updated_at as the record version: edits supersede, unchanged is a no-op.
		version: Date.parse(s.updated_at),
	};
}

// Runs the enabled directions: pushes Cove sessions changed since the last
// sync (or, with full=true, every session in the 30 day window) to Health
// Connect, and imports sessions other apps recorded there. A call that
// overlaps a run in flight shares it, except a full request during an
// incremental run, which runs after it. Resolves to the number of sessions
// written, imported or removed. The count is approximate: the overlap re-sends
// recent edits and re-fetches recent stubs, so an idle run can report more
// than 0. Callers treat it as informational only. The directions are
// independent: one failing does not stop the other, and the first error is
// rethrown afterwards, leaving that direction's timestamp untouched so the next
// run retries.
//
// Sessions deleted in Cove, wherever it happened (web, MCP, another device, or
// while sync was off), reach Health Connect as tombstone stubs in the same
// response and are deleted by id, so deletes are hard deletes there too. A
// tombstone only lives as long as the server keeps it; a phone that stays
// offline longer than that can miss a delete.
export function syncHealthConnect({ full = false } = {}) {
	if (!isHealthConnectSyncEnabled() && !isHealthConnectImportEnabled()) {
		return Promise.resolve(0);
	}
	if (inFlight && full && !inFlightFull) {
		const next = inFlight
			.catch(() => {})
			.then(() => syncHealthConnect({ full: true }));
		return next;
	}
	if (!inFlight) {
		inFlightFull = full;
		inFlight = runSync(full).finally(() => {
			inFlight = null;
			inFlightFull = false;
		});
	}
	return inFlight;
}

async function runSync(full) {
	const startedAt = Date.now();
	let count = 0;
	let failure = null;
	if (isHealthConnectSyncEnabled()) {
		try {
			count += await runWrite(full, startedAt);
		} catch (err) {
			failure = err;
		}
	}
	if (isHealthConnectImportEnabled()) {
		try {
			count += await runImport(startedAt);
		} catch (err) {
			failure ??= err;
		}
	}
	if (failure) throw failure;
	return count;
}

async function runWrite(full, startedAt) {
	const last = Date.parse(localStorage.getItem(LAST_SYNC_KEY) ?? "");
	const windowStart = startedAt - WINDOW_MS;
	const since =
		full || Number.isNaN(last)
			? windowStart
			: Math.max(last - OVERLAP_MS, windowStart);

	const r = await apiFetch(
		`/api/sessions?updated_since=${encodeURIComponent(new Date(since).toISOString())}&include_deleted=true`,
	);
	if (!r.ok) throw new Error("Failed to fetch sessions");
	const entries = await r.json();
	const records = entries
		.filter((e) => !e.deleted)
		.map(toHealthConnectRecord)
		.filter(Boolean)
		// An edit can touch an old session; it still stays out of the window.
		.filter((rec) => Date.parse(rec.startTime) >= windowStart);
	// Deleting by clientRecordId is not bound by the 30 day read window, and
	// deleting an id that was never written is a no-op. The stubs themselves are
	// bounded by it: since is clamped to windowStart, so a session deleted more
	// than 30 days ago is never fetched. It started before it was deleted, so it
	// falls outside the 30 day window Cove syncs. If an earlier sync had written
	// it, that record is left behind in Health Connect, where other apps still
	// see it.
	const deletedIds = entries.filter((e) => e.deleted).map((e) => String(e.id));

	for (let i = 0; i < records.length; i += BATCH_SIZE) {
		await writeExerciseSessions(records.slice(i, i + BATCH_SIZE));
	}
	for (let i = 0; i < deletedIds.length; i += BATCH_SIZE) {
		await deleteExerciseSessions(deletedIds.slice(i, i + BATCH_SIZE));
	}
	localStorage.setItem(LAST_SYNC_KEY, new Date(startedAt).toISOString());
	return records.length + deletedIds.length;
}

const pad = (n) => String(n).padStart(2, "0");
const utcDate = (ms) => {
	const d = new Date(ms);
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

// A record other apps wrote, as opposed to one Cove exported. The package name
// is set by Health Connect and cannot be faked; the clientRecordId prefix
// covers records from another build of Cove.
function isForeignRecord(rec, ownPackage) {
	return (
		rec.packageName !== ownPackage &&
		!rec.clientRecordId?.startsWith(COVE_RECORD_PREFIX)
	);
}

const sameInstant = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 1000;

// Runs fn over items a few at a time. A failure does not stop the rest; the
// number of failures is returned so the caller can report them once the whole
// pass is done.
async function mapInChunks(items, fn) {
	let failed = 0;
	for (let i = 0; i < items.length; i += IMPORT_CONCURRENCY) {
		const results = await Promise.allSettled(
			items.slice(i, i + IMPORT_CONCURRENCY).map(fn),
		);
		failed += results.filter((r) => r.status === "rejected").length;
	}
	return failed;
}

// Imports sessions other apps wrote to Health Connect in the last 30 days and
// mirrors their deletions. Always covers the whole window: another app can sync
// a workout hours after it ended, so no start-time watermark is safe.
//
// A workout deleted in Cove while its Health Connect record still exists is
// imported again on the next run: Cove keeps no record of such deletes.
//
// Only sessions Cove imported (source "health_connect") are ever deleted, and
// only when they started comfortably inside the window and the read returned
// data, so a revoked permission or a truncated read cannot wipe them.
async function runImport(startedAt) {
	const windowStart = startedAt - WINDOW_MS;
	const hc = await readExerciseSessions(new Date(windowStart).toISOString());
	// The installed app predates the read method: skip, and never delete.
	if (!hc) return 0;

	const foreign = hc.records.filter((rec) =>
		isForeignRecord(rec, hc.ownPackage),
	);
	const r = await apiFetch(
		`/api/sessions?from=${utcDate(windowStart - DAY_MS)}`,
	);
	if (!r.ok) throw new Error("Failed to fetch sessions");
	const imported = new Map();
	for (const s of await r.json()) {
		if (s.source === "health_connect" && s.health_connect_id) {
			imported.set(s.health_connect_id, s);
		}
	}

	const upserts = foreign.filter((rec) => {
		const existing = imported.get(rec.id);
		return (
			!existing ||
			!sameInstant(existing.started_at, rec.startTime) ||
			!sameInstant(existing.completed_at, rec.endTime)
		);
	});
	let failed = await mapInChunks(upserts, async (rec) => {
		const res = await apiFetch(
			`/api/sessions/health-connect/${encodeURIComponent(rec.id)}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					hc_exercise_type: rec.exerciseType,
					source_activity: `EXERCISE_TYPE_${rec.exerciseType}`,
					started_at: rec.startTime,
					completed_at: rec.endTime,
					duration_s: Math.round(
						(Date.parse(rec.endTime) - Date.parse(rec.startTime)) / 1000,
					),
				}),
			},
		);
		if (!res.ok) throw new Error("Failed to import session");
	});

	let removed = 0;
	if (hc.records.length > 0) {
		const present = new Set(foreign.map((rec) => rec.id));
		const gone = [...imported.values()].filter(
			(s) =>
				!present.has(s.health_connect_id) &&
				Date.parse(s.started_at) >= windowStart + DAY_MS,
		);
		failed += await mapInChunks(gone, async (s) => {
			const res = await apiFetch(
				`/api/sessions/health-connect/${encodeURIComponent(s.health_connect_id)}`,
				{ method: "DELETE" },
			);
			// 404: already gone.
			if (!res.ok && res.status !== 404) {
				throw new Error("Failed to remove session");
			}
		});
		removed = gone.length;
	}

	// One odd record (a 400, a 409 for an open session) must not block the rest,
	// so everything above ran; report the failures once, leaving the import time
	// unset so the next run retries them.
	if (failed > 0) throw new Error(`${failed} session(s) failed to sync`);
	localStorage.setItem(LAST_IMPORT_KEY, new Date(startedAt).toISOString());
	return upserts.length + removed;
}

// Removes a deleted Cove session from Health Connect. Failures are swallowed:
// the Cove delete already succeeded and there is nothing for the user to retry.
export async function removeFromHealthConnect(id) {
	if (!isHealthConnectSyncEnabled()) return;
	try {
		await deleteExerciseSessions([String(id)]);
	} catch (err) {
		console.warn("Health Connect delete failed", err);
	}
}

// Fire-and-forget sync for call sites that have no UI for reporting errors.
export function syncHealthConnectQuietly() {
	syncHealthConnect().catch((err) =>
		console.warn("Health Connect sync failed", err),
	);
}
