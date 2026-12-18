// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { describe, expect, it } from "vitest";
import { RingBuffer } from "./ringBuffer.js";

describe("RingBuffer", () => {
	it("is empty at first", () => {
		const b = new RingBuffer(4);
		expect(b.latest()).toBeNull();
		expect(b.snapshot()).toEqual([]);
	});

	it("returns the latest sample", () => {
		const b = new RingBuffer(4);
		b.push(1, 10);
		b.push(2, 20);
		expect(b.latest()).toEqual({ kg: 2, tMs: 20 });
	});

	it("overwrites the oldest samples when full, keeping order", () => {
		const b = new RingBuffer(3);
		for (let i = 1; i <= 5; i++) b.push(i, i * 10);
		expect(b.snapshot().map((s) => s.kg)).toEqual([3, 4, 5]);
		expect(b.latest().kg).toBe(5);
	});

	it("averages samples within the window of the newest", () => {
		const b = new RingBuffer(8);
		b.push(100, 0); // outside the window
		b.push(10, 900);
		b.push(20, 950);
		b.push(30, 1000);
		expect(b.meanWithin(200)).toBe(20);
		expect(new RingBuffer(2).meanWithin(200)).toBeNull();
	});

	it("averages across a wrapped buffer", () => {
		const b = new RingBuffer(3);
		for (let i = 0; i < 5; i++) b.push(i * 10, i);
		expect(b.meanWithin(10)).toBe(30);
	});

	it("clears", () => {
		const b = new RingBuffer(3);
		b.push(1, 1);
		b.clear();
		expect(b.latest()).toBeNull();
	});
});
