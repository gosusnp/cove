// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { Capacitor } from "@capacitor/core";
import { apiFetch } from "./api.js";
import {
	deleteExerciseSessions,
	writeExerciseSessions,
} from "./healthConnect.js";

const ENABLED_KEY = "hc_sync_enabled";
const LAST_SYNC_KEY = "hc_last_sync_ts";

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

export function getLastHealthConnectSync() {
	return localStorage.getItem(LAST_SYNC_KEY);
}

export function clearLastHealthConnectSync() {
	localStorage.removeItem(LAST_SYNC_KEY);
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

// Pushes Cove sessions changed since the last sync (or, with full=true, every
// session in the 30 day window) to Health Connect. A call that overlaps a run in flight shares it,
// except a full request during an incremental run, which runs after it.
// Resolves to the number of sessions written; rejects on failure, leaving the
// last-sync timestamp untouched so the next run retries.
//
// Sessions deleted in Cove outside this device (web, MCP) or while sync was
// off are not removed from Health Connect: there is no deletion feed to read.
export function syncHealthConnect({ full = false } = {}) {
	if (!isHealthConnectSyncEnabled()) return Promise.resolve(0);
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
	const last = Date.parse(getLastHealthConnectSync() ?? "");
	const windowStart = startedAt - WINDOW_MS;
	const since =
		full || Number.isNaN(last)
			? windowStart
			: Math.max(last - OVERLAP_MS, windowStart);

	const r = await apiFetch(
		`/api/sessions?updated_since=${encodeURIComponent(new Date(since).toISOString())}`,
	);
	if (!r.ok) throw new Error("Failed to fetch sessions");
	const records = (await r.json())
		.map(toHealthConnectRecord)
		.filter(Boolean)
		// An edit can touch an old session; it still stays out of the window.
		.filter((rec) => Date.parse(rec.startTime) >= windowStart);

	for (let i = 0; i < records.length; i += BATCH_SIZE) {
		await writeExerciseSessions(records.slice(i, i + BATCH_SIZE));
	}
	localStorage.setItem(LAST_SYNC_KEY, new Date(startedAt).toISOString());
	return records.length;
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
