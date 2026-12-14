// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// Turns off Capgo autoUpdate in the generated Android config so a local build
// keeps running its bundled assets instead of the downloaded production OTA
// bundle. Only touches the output of `cap sync`, never capacitor.config.json.
// Usage: node scripts/disable-ota.mjs

import { readFileSync, writeFileSync } from "node:fs";

const path = "../android/app/src/main/assets/capacitor.config.json";
const config = JSON.parse(readFileSync(path, "utf8"));
if (!config.plugins?.CapacitorUpdater) {
	throw new Error(`No CapacitorUpdater config in ${path}; run cap sync first`);
}
config.plugins.CapacitorUpdater.autoUpdate = false;
writeFileSync(path, `${JSON.stringify(config, null, "\t")}\n`);
console.log("Disabled CapacitorUpdater autoUpdate in", path);
