// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { Capacitor, registerPlugin } from "@capacitor/core";

const HealthConnect = registerPlugin("HealthConnect", {
	web: {
		isAvailable: async () => ({ available: false }),
		requestPermission: async () => ({ granted: false }),
		openSettings: async () => {},
		writeExerciseSessions: async () => {},
		deleteExerciseSessions: async () => {},
		readExerciseSessions: async () => ({ ownPackage: "", records: [] }),
	},
});

export async function isHealthConnectAvailable() {
	if (Capacitor.getPlatform() !== "android") return false;
	const { available } = await HealthConnect.isAvailable();
	return available;
}

// access is "write" (export Cove sessions) or "read" (import from other apps).
export async function requestHealthConnectPermission(access = "write") {
	if (Capacitor.getPlatform() !== "android") return false;
	const { granted } = await HealthConnect.requestPermission({ access });
	return granted;
}

export async function openHealthConnectSettings() {
	if (Capacitor.getPlatform() !== "android") return;
	await HealthConnect.openSettings();
}

// Upserts sessions: [{ id, startTime, endTime, exerciseType, version }].
export async function writeExerciseSessions(sessions) {
	if (Capacitor.getPlatform() !== "android") return;
	await HealthConnect.writeExerciseSessions({ sessions });
}

// Deletes previously written sessions by Cove session id.
export async function deleteExerciseSessions(ids) {
	if (Capacitor.getPlatform() !== "android") return;
	await HealthConnect.deleteExerciseSessions({ ids });
}

// Reads sessions that started at or after startTime (ISO-8601) from every app:
// { ownPackage, records: [{ id, clientRecordId, packageName, exerciseType,
// startTime, endTime }] }. Resolves to null when the installed app predates
// this plugin method (an OTA bundle can reach a phone before its APK updates).
export async function readExerciseSessions(startTime) {
	if (Capacitor.getPlatform() !== "android") return null;
	try {
		return await HealthConnect.readExerciseSessions({ startTime });
	} catch (err) {
		if (err?.code === "UNIMPLEMENTED") return null;
		throw err;
	}
}
