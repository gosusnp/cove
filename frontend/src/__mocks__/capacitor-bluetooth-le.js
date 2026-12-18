// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// Minimal jsdom stand-in for @capacitor-community/bluetooth-le. Tests that need
// specific behaviour override these with vi.spyOn.
export const BleClient = {
	initialize: async () => {},
	requestDevice: async () => ({
		deviceId: "mock-device",
		name: "Progressor_mock",
	}),
	connect: async () => {},
	disconnect: async () => {},
	startNotifications: async () => {},
	stopNotifications: async () => {},
	write: async () => {},
	// Reports the Progressor service so the connect-time check passes by default.
	getServices: async () => [
		{
			uuid: "7e4e1701-1ea6-40c9-9dcc-13d34ffead57",
			characteristics: [],
		},
	],
	discoverServices: async () => {},
};
