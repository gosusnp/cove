// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { describe, expect, it } from "vitest";
import {
	computeScrollTop,
	cursorKey,
	firstUncheckedKey,
	nextScrollTarget,
} from "./autoScroll.js";

const keys = ["0-0-0", "0-0-1", "0-1-0", "0-1-1"];

describe("nextScrollTarget", () => {
	it("targets the next item below", () => {
		expect(nextScrollTarget(keys, {}, { "0-0-0": true })).toBe("0-0-1");
	});

	it("crosses section boundaries", () => {
		const prev = { "0-0-0": true };
		const next = { "0-0-0": true, "0-0-1": true };
		expect(nextScrollTarget(keys, prev, next)).toBe("0-1-0");
	});

	it("still scrolls when an item above was skipped", () => {
		expect(nextScrollTarget(keys, {}, { "0-0-1": true })).toBe("0-1-0");
	});

	it("skips already-checked items below", () => {
		const prev = { "0-0-1": true };
		const next = { "0-0-0": true, "0-0-1": true };
		expect(nextScrollTarget(keys, prev, next)).toBe("0-1-0");
	});

	it("uses the last newly checked item for multi-check (section swipe)", () => {
		const next = { "0-0-0": true, "0-0-1": true };
		expect(nextScrollTarget(keys, {}, next)).toBe("0-1-0");
	});

	it("does not scroll on uncheck", () => {
		expect(nextScrollTarget(keys, { "0-0-0": true }, {})).toBeNull();
	});

	it("returns null when everything is done", () => {
		const all = Object.fromEntries(keys.map((k) => [k, true]));
		const prev = { ...all };
		delete prev["0-1-1"];
		expect(nextScrollTarget(keys, prev, all)).toBeNull();
	});

	it("returns null with no change", () => {
		expect(nextScrollTarget(keys, {}, {})).toBeNull();
	});
});

describe("computeScrollTop", () => {
	it("places the item just below the sticky header", () => {
		expect(
			computeScrollTop({
				containerTop: 100,
				containerScrollTop: 200,
				itemTop: 500,
				stickyHeight: 32,
			}),
		).toBe(568);
	});

	it("clamps to zero", () => {
		expect(
			computeScrollTop({
				containerTop: 100,
				containerScrollTop: 0,
				itemTop: 110,
				stickyHeight: 32,
			}),
		).toBe(0);
	});
});

describe("firstUncheckedKey", () => {
	it("returns the first unchecked item, even with gaps above", () => {
		expect(firstUncheckedKey(keys, { "0-0-1": true })).toBe("0-0-0");
		expect(firstUncheckedKey(keys, { "0-0-0": true, "0-0-1": true })).toBe(
			"0-1-0",
		);
	});

	it("returns null when everything is checked or there are no items", () => {
		const all = Object.fromEntries(keys.map((k) => [k, true]));
		expect(firstUncheckedKey(keys, all)).toBeNull();
		expect(firstUncheckedKey([], {})).toBeNull();
	});
});

describe("cursorKey", () => {
	it("is the first item when nothing is checked", () => {
		expect(cursorKey(keys, {})).toBe("0-0-0");
	});

	it("is the first unchecked item after the highest checked one", () => {
		expect(cursorKey(keys, { "0-0-0": true })).toBe("0-0-1");
		expect(cursorKey(keys, { "0-0-0": true, "0-0-1": true })).toBe("0-1-0");
	});

	it("does not revisit a skipped item above the highest checked", () => {
		expect(cursorKey(keys, { "0-0-1": true })).toBe("0-1-0");
	});

	it("is null when nothing is left below", () => {
		const all = Object.fromEntries(keys.map((k) => [k, true]));
		expect(cursorKey(keys, all)).toBeNull();
		expect(cursorKey(keys, { "0-1-1": true })).toBeNull();
		expect(cursorKey([], {})).toBeNull();
	});
});
