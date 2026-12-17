// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

// Auto-scroll helpers for the session tracker checklist.
//
// Split in two so the interesting logic is testable without layout (jsdom has
// none): nextScrollTarget decides WHICH item to scroll to, computeScrollTop
// decides WHERE to scroll the container.

// Returns the key of the item to scroll to after a change in checked state, or
// null when no scroll is wanted.
//
// orderedKeys: every item key in visual (top-to-bottom) order.
// prev, next:  checked maps ({ [key]: true }) before and after the change.
//
// Completing an item always scrolls to the first unchecked item below it (the
// last newly checked one, if several were checked at once, e.g. a section
// swipe). Skipped items above don't matter, so one skipped exercise doesn't
// disable auto-scroll. Unchecking never scrolls.
export function nextScrollTarget(orderedKeys, prev, next) {
	let lastNew = -1;
	for (let i = 0; i < orderedKeys.length; i++) {
		const k = orderedKeys[i];
		if (next[k] && !prev[k]) lastNew = i;
	}
	if (lastNew === -1) return null;

	for (let i = lastNew + 1; i < orderedKeys.length; i++) {
		if (!next[orderedKeys[i]]) return orderedKeys[i];
	}
	return null;
}

// Returns the key of the first unchecked item in visual order, or null when
// everything is checked. Used to resume at the right place after a restore.
export function firstUncheckedKey(orderedKeys, checked) {
	for (const k of orderedKeys) {
		if (!checked[k]) return k;
	}
	return null;
}

// Returns the key of the current item: the first unchecked item after the
// highest checked one (or the first item when nothing is checked). Null when
// nothing is left. Matches the auto-scroll rule, so a skipped item above the
// current position is not revisited.
export function cursorKey(orderedKeys, checked) {
	let hi = -1;
	for (let i = 0; i < orderedKeys.length; i++) {
		if (checked[orderedKeys[i]]) hi = i;
	}
	for (let i = hi + 1; i < orderedKeys.length; i++) {
		if (!checked[orderedKeys[i]]) return orderedKeys[i];
	}
	return null;
}

// Returns the container scrollTop that places the item directly below the
// sticky section header.
//
// containerTop / itemTop are viewport coordinates (getBoundingClientRect().top).
// stickyHeight is the height of a pinned section header; every header has the
// same height and exactly one is pinned at a time, so one value is enough.
export function computeScrollTop({
	containerTop,
	containerScrollTop,
	itemTop,
	stickyHeight,
}) {
	const top = itemTop - containerTop + containerScrollTop - stickyHeight;
	return Math.max(0, Math.round(top));
}

// Scrolls `container` so the item with data-item-key=`key` sits just below the
// pinned section header. No-op when the item or container is missing.
export function scrollToItem(container, key, behavior = "smooth") {
	if (!container || typeof container.scrollTo !== "function") return;
	const item = container.querySelector(`[data-item-key="${CSS.escape(key)}"]`);
	if (!item) return;
	const header = container.querySelector("[data-checklist-header]");
	const top = computeScrollTop({
		containerTop: container.getBoundingClientRect().top,
		containerScrollTop: container.scrollTop,
		itemTop: item.getBoundingClientRect().top,
		stickyHeight: header ? header.getBoundingClientRect().height : 0,
	});
	container.scrollTo({ top, behavior });
}
