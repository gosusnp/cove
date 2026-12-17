// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { describe, expect, it } from "vitest";
import { formatCountdown } from "./guide.js";

describe("formatCountdown", () => {
	it("formats M:SS", () => {
		expect(formatCountdown(7)).toBe("0:07");
		expect(formatCountdown(65)).toBe("1:05");
		expect(formatCountdown(600)).toBe("10:00");
	});

	it("rounds partial seconds up", () => {
		expect(formatCountdown(6.2)).toBe("0:07");
		expect(formatCountdown(0.1)).toBe("0:01");
	});

	it("clamps negatives to zero", () => {
		expect(formatCountdown(-3)).toBe("0:00");
	});
});
