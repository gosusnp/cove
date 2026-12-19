// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

import { effect, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { useLocation } from "preact-iso";
import { KeepAwake } from "@capacitor-community/keep-awake";
import {
	Bluetooth,
	BluetoothConnected,
	Pause,
	Play,
	Square,
	Timer,
} from "lucide-preact";
import { useAuth } from "../Auth.jsx";
import { Button } from "../components/ui/Button.jsx";
import {
	CheckList,
	CheckListItem,
	CheckListSection,
} from "../components/ui/CheckList.jsx";
import { Combobox } from "../components/ui/Combobox.jsx";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogTitle,
} from "../components/ui/Dialog.jsx";
import { TextField } from "../components/ui/TextField.jsx";
import { ConfirmDialog } from "../components/ui/ConfirmDialog.jsx";
import { SessionSummaryDialog } from "./SessionSummaryDialog.jsx";
import {
	BoulderingTracker,
	serializeBoulderingEntries,
} from "./BoulderingTracker.jsx";
import { apiFetch } from "../lib/api.js";
import {
	cursorKey,
	firstUncheckedKey,
	nextScrollTarget,
	scrollToItem,
} from "../lib/autoScroll.js";
import { syncHealthConnectQuietly } from "../lib/healthConnectSync.js";
import { ActivityPicker } from "../components/shared/ActivityPicker.jsx";
import { GuideCountdown } from "../components/shared/GuideCountdown.jsx";
import { LoadMeter } from "../components/shared/LoadMeter.jsx";
import { LoadReadout } from "../components/shared/LoadReadout.jsx";
import { STATE as LOAD_STATE } from "../lib/load/loadSource.js";
import { TindeqLoadSource } from "../lib/load/tindeqLoadSource.js";
import {
	convertFitnessWeight,
	useUnitPreferences,
} from "../hooks/useUnitPreferences.js";
import { useDialog } from "../hooks/useDialog.js";
import { useLoadHold } from "../hooks/useLoadHold.js";
import { useGuideTimer } from "../hooks/useGuideTimer.js";

// Formats elapsed seconds as HH:MM:SS.
function formatElapsed(totalSeconds) {
	const h = Math.floor(totalSeconds / 3600);
	const m = Math.floor((totalSeconds % 3600) / 60);
	const s = totalSeconds % 60;
	return [
		String(h).padStart(2, "0"),
		String(m).padStart(2, "0"),
		String(s).padStart(2, "0"),
	].join(":");
}

// Flatten a program's sets × rounds into CheckList sections.
// Each section has a label and the list of exercises for that round.
function flattenProgram(program) {
	const sections = [];
	for (const set of program.sets ?? []) {
		const rounds = set.rounds ?? 1;
		for (let r = 1; r <= rounds; r++) {
			const roundPart = rounds > 1 ? `Round ${r} of ${rounds}` : null;
			const label = [set.name, roundPart].filter(Boolean).join(" · ");
			sections.push({ label, exercises: set.exercises ?? [] });
		}
	}
	return sections;
}

// Checklist item keys in visual order, matching the "pi-i-j" keys used for
// checkedItems and CheckListItem's itemKey.
function orderedItemKeys(programs) {
	const keys = [];
	programs.forEach((prog, pi) => {
		flattenProgram(prog).forEach(({ exercises }, i) => {
			for (let j = 0; j < exercises.length; j++) keys.push(`${pi}-${i}-${j}`);
		});
	});
	return keys;
}

// Label and duration (null for rep items) of every checklist item, by key.
function itemInfoByKey(programs) {
	const info = {};
	programs.forEach((prog, pi) => {
		flattenProgram(prog).forEach(({ exercises }, i) => {
			exercises.forEach((ex, j) => {
				info[`${pi}-${i}-${j}`] = {
					label: formatLabel(ex),
					durationS: ex.duration_s > 0 ? ex.duration_s : null,
					// A timed item with a weight is a load hold when a Tindeq is
					// connected: the weight is the target force. Rests have none.
					targetKg:
						ex.duration_s > 0 && ex.weight > 0
							? convertFitnessWeight(ex.weight, ex.weight_unit ?? "kg", "kg")
							: null,
				};
			});
		});
	});
	return info;
}

// Format the primary label for a program exercise.
// Quantity prefix (reps and/or duration) comes before the name.
function formatLabel(ex) {
	const prefix = [
		ex.reps ? `${ex.reps}x` : null,
		ex.duration_s ? `${ex.duration_s}s` : null,
	]
		.filter(Boolean)
		.join(" ");
	return prefix ? `${prefix} ${ex.name}` : ex.name;
}

// Format the subtitle line for a program exercise (weight and laterality).
// Returns an empty string when neither is set; the subtitle slot is always
// rendered to keep item height consistent and maximise the swipe target.
//
// This is a consumption context: weight is converted to the viewer's preferred
// unit regardless of the stored unit. Edit contexts (e.g. ProgramDetail) render
// the stored unit directly without conversion.
function formatSubtitle(ex, fitnessWeightUnit) {
	const parts = [];
	if (ex.weight) {
		const fromUnit = ex.weight_unit ?? "kg";
		const converted = convertFitnessWeight(
			ex.weight,
			fromUnit,
			fitnessWeightUnit,
		);
		parts.push(`${converted} ${fitnessWeightUnit}`);
	}
	if (ex.laterality) parts.push(ex.laterality);
	return parts.join(" · ");
}

// Build a synthetic program object for free-form sessions (no program selected).
// Produces a single set of 1 round with one exercise named after the activity,
// so the tracking screen has a consistent CheckList UI regardless of program use.
function syntheticProgram(activityName) {
	return {
		name: activityName,
		sets: [
			{
				name: activityName,
				rounds: 1,
				exercises: [{ name: activityName }],
			},
		],
	};
}

export function SessionTracker() {
	const { user } = useAuth();
	const { route } = useLocation();
	const { fitnessWeightUnit } = useUnitPreferences();

	// Programs for optional selector.
	const programs = useSignal([]);
	const selectedProgramId = useSignal("");

	// Timer state.
	const elapsed = useSignal(0); // seconds
	const running = useSignal(false);
	const intervalRef = useRef(null);
	const segmentStartRef = useRef(null); // Date.now() when current segment began
	const accumulatedRef = useRef(0); // total seconds from all prior segments

	// Session state.
	const sessionId = useSignal(null); // null until session is created
	const saving = useSignal(false);
	const saveError = useSignal("");

	// Notes field.
	const notes = useSignal("");

	// Bouldering entries — populated by BoulderingTracker when activity is bouldering.
	const bouldEntries = useSignal([]);

	// Activity field (pre-filled from selected program).
	const activity = useSignal("");

	// Summary dialog state.
	const showSummary = useSignal(false);
	const perceivedEffort = useSignal(null); // 1–10 or null
	const summaryElapsed = useSignal(0); // elapsed captured when End Session is tapped
	const completedAtRef = useRef(null); // Date captured when End Session is tapped

	// Full program detail (fetched on selection to get structure field).
	const programDetail = useSignal(null);

	// Programs being tracked in the current session (for CheckList rendering).
	// Populated on Start and appended to via "Add Program".
	const sessionPrograms = useSignal([]);

	// Checked state for all CheckListItems, keyed by "${programIndex}-${sectionIndex}-${exerciseIndex}".
	const checkedItems = useSignal({});

	// Scroll container for the checklist, and the checked state seen by the
	// last auto-scroll pass (to detect which item was just completed).
	const scrollRef = useRef(null);
	const prevCheckedRef = useRef({});
	// Set when a saved session is restored; the next scroll pass resumes at the
	// first incomplete item instead of diffing against the previous state.
	const resumeScrollRef = useRef(false);
	const scrollFrameRef = useRef(0);

	// ISO timestamp captured when the session was started (for localStorage).
	const startedAtRef = useRef(null);

	// Abort dialog state.
	const abortDialog = useDialog();

	// Add Program dialog state.
	const addProgramDialog = useDialog();
	const addProgramId = useSignal("");
	const addingProgram = useSignal(false);
	const addProgramError = useSignal("");

	// Restore in-flight session from localStorage on mount.
	useEffect(() => {
		const raw = localStorage.getItem("cove_active_workout_session");
		if (!raw) return;
		try {
			const data = JSON.parse(raw);
			sessionId.value = data.sessionId;
			startedAtRef.current = data.startedAt ?? null;
			activity.value = data.activity ?? "";
			sessionPrograms.value = data.sessionPrograms ?? [];
			checkedItems.value = data.checkedItems ?? {};
			resumeScrollRef.current = true;
			bouldEntries.value = data.bouldEntries ?? [];
			notes.value = data.notes ?? "";
			accumulatedRef.current = data.accumulatedS ?? 0;
			if (data.running && data.segmentStart) {
				segmentStartRef.current = data.segmentStart;
				elapsed.value =
					Math.floor((Date.now() - data.segmentStart) / 1000) +
					(data.accumulatedS ?? 0);
				running.value = true;
			} else {
				elapsed.value = data.accumulatedS ?? 0;
			}
		} catch {
			localStorage.removeItem("cove_active_workout_session");
		}
	}, []);

	// Auto-scroll after a completion (to the next unchecked item below it), and
	// once after restoring a saved session (to the first incomplete item).
	// Runs after render so layout (strikethrough, swipe reset) has settled
	// before measuring.
	useEffect(() => {
		const prev = prevCheckedRef.current;
		const next = checkedItems.value;
		prevCheckedRef.current = next;
		const keys = orderedItemKeys(sessionPrograms.value);

		let target;
		let behavior = "smooth";
		if (resumeScrollRef.current && keys.length > 0) {
			resumeScrollRef.current = false;
			target = firstUncheckedKey(keys, next);
			behavior = "auto"; // Fresh mount: jump, don't animate.
		} else {
			target = nextScrollTarget(keys, prev, next);
		}
		if (!target) return;
		// Deliberately not cancelled on re-run: a follow-up pass with no target
		// (e.g. the restore render settling) must not drop a pending scroll.
		cancelAnimationFrame(scrollFrameRef.current);
		scrollFrameRef.current = requestAnimationFrame(() =>
			scrollToItem(scrollRef.current, target, behavior),
		);
	}, [checkedItems.value, sessionPrograms.value]);
	useEffect(() => () => cancelAnimationFrame(scrollFrameRef.current), []);

	// The current item (highlighted in the list) follows the checked state.
	const currentKey = cursorKey(
		orderedItemKeys(sessionPrograms.value),
		checkedItems.value,
	);

	// Guide mode: a countdown that follows the checklist cursor and checks timed
	// items off as they finish. Off by default each session; not persisted.
	const guide = useSignal(false);
	// Pauses the guide (countdown and load hold) without pausing the session.
	const guidePaused = useSignal(false);
	// True from turning the guide on until the first tap on the countdown row,
	// which starts it. Distinguishes "not started" from "paused".
	const guideReady = useSignal(false);

	// Tindeq Progressor connection. Lives for the page; disconnected on leave.
	const loadSourceRef = useRef(null);
	if (loadSourceRef.current == null) {
		loadSourceRef.current = new TindeqLoadSource();
	}
	const loadSource = loadSourceRef.current;
	useEffect(() => () => void loadSource.disconnect(), [loadSource]);
	const loadLinked = [LOAD_STATE.CONNECTING, LOAD_STATE.CONNECTED].includes(
		loadSource.state.value,
	);
	const itemInfo = itemInfoByKey(sessionPrograms.value);
	const currentInfo = currentKey ? itemInfo[currentKey] : null;

	// With a Tindeq connected, a guided item that has a weight and a duration
	// becomes a load hold: the countdown counts only time in the target band
	// and the item completes when the load is released.
	const holdActive =
		guide.value &&
		sessionId.value != null &&
		loadSource.state.value === LOAD_STATE.CONNECTED &&
		currentInfo?.targetKg != null;
	const completeItem = (key) => {
		// Same write a swipe does.
		checkedItems.value = { ...checkedItems.value, [key]: true };
	};
	const loadHold = useLoadHold({
		source: loadSource,
		active: holdActive,
		running: running.value && !guidePaused.value,
		itemKey: currentKey,
		targetKg: currentInfo?.targetKg ?? null,
		durationS: currentInfo?.durationS ?? null,
		onReleased: completeItem,
	});
	const guideTimer = useGuideTimer({
		enabled: guide.value && sessionId.value != null && !holdActive,
		running: running.value && !guidePaused.value,
		cursorKey: currentKey,
		durationS: currentInfo?.durationS ?? null,
		onComplete: completeItem,
	});

	// Persist active session to localStorage whenever tracked state changes.
	useEffect(() => {
		return effect(() => {
			if (sessionId.value == null) return;
			localStorage.setItem(
				"cove_active_workout_session",
				JSON.stringify({
					sessionId: sessionId.value,
					startedAt: startedAtRef.current,
					activity: activity.value,
					sessionPrograms: sessionPrograms.value,
					checkedItems: checkedItems.value,
					bouldEntries: bouldEntries.value,
					notes: notes.value,
					accumulatedS: accumulatedRef.current,
					segmentStart: segmentStartRef.current,
					running: running.value,
				}),
			);
		});
	}, []);

	// Load programs list for the selector.
	useEffect(() => {
		if (!user) return;
		apiFetch("/api/programs")
			.then((r) => (r.ok ? r.json() : Promise.reject()))
			.then((data) => {
				programs.value = data;
			})
			.catch(() => {});
	}, [!!user]);

	// Fetch full program detail (including structure) when selection changes.
	useEffect(() => {
		programDetail.value = null;
		if (!selectedProgramId.value) {
			// Don't clear activity when a session is already running (e.g. restored from localStorage).
			if (sessionId.value == null) {
				activity.value = "";
			}
			return;
		}
		apiFetch(`/api/programs/${selectedProgramId.value}`)
			.then((r) => (r.ok ? r.json() : Promise.reject()))
			.then((data) => {
				programDetail.value = data;
				activity.value = data.activity ?? "";
			})
			.catch(() => {});
	}, [user, selectedProgramId.value]);

	// Wake lock: keep screen on while timer is running.
	useEffect(() => {
		if (running.value) {
			KeepAwake.keepAwake().catch(() => {});
			return () => {
				KeepAwake.allowSleep().catch(() => {});
			};
		}
	}, [running.value]);

	// Timer tick: compute elapsed from timestamp so backgrounding doesn't lose time.
	useEffect(() => {
		if (running.value) {
			intervalRef.current = setInterval(() => {
				if (!segmentStartRef.current) return;
				elapsed.value =
					Math.floor((Date.now() - segmentStartRef.current) / 1000) +
					accumulatedRef.current;
			}, 1000);
		} else {
			clearInterval(intervalRef.current);
		}
		return () => clearInterval(intervalRef.current);
	}, [running.value]);

	// Snap elapsed immediately when the app is foregrounded.
	useEffect(() => {
		function handleVisibility() {
			if (!document.hidden && running.value && segmentStartRef.current) {
				elapsed.value =
					Math.floor((Date.now() - segmentStartRef.current) / 1000) +
					accumulatedRef.current;
			}
		}
		document.addEventListener("visibilitychange", handleVisibility);
		return () =>
			document.removeEventListener("visibilitychange", handleVisibility);
	}, []);

	// Start session: create server record, then start timer.
	async function handleStart() {
		if (!user) return;
		saving.value = true;
		saveError.value = "";
		try {
			// If a program is selected but its detail hasn't loaded yet (e.g. the
			// user tapped Start before the background fetch resolved), fetch it now.
			let prog = programDetail.value;
			if (selectedProgramId.value && !prog) {
				const dr = await apiFetch(`/api/programs/${selectedProgramId.value}`);
				if (dr.ok) {
					prog = await dr.json();
					programDetail.value = prog;
					activity.value = prog.activity ?? "";
				}
			}
			const startedAt = new Date().toISOString();
			startedAtRef.current = startedAt;
			const body = {
				started_at: startedAt,
				activity: activity.value || null,
				...(prog && {
					program_id: prog.id,
					program_name: prog.name,
					program_structure: prog.structure ?? null,
				}),
			};
			const r = await apiFetch("/api/sessions", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			if (!r.ok) {
				const errBody = await r.json().catch(() => null);
				throw new Error(errBody?.error || "Failed to start session");
			}
			const data = await r.json();
			sessionId.value = data.id;
			segmentStartRef.current = Date.now();
			running.value = true;

			// Initialise the session program list for CheckList rendering.
			if (prog) {
				sessionPrograms.value = [prog];
			} else if (activity.value) {
				sessionPrograms.value = [syntheticProgram(activity.value)];
			}
		} catch (err) {
			saveError.value = err.message;
		} finally {
			saving.value = false;
		}
	}

	function handlePause() {
		accumulatedRef.current += Math.floor(
			(Date.now() - segmentStartRef.current) / 1000,
		);
		elapsed.value = accumulatedRef.current;
		segmentStartRef.current = null;
		running.value = false;
	}

	function handleResume() {
		segmentStartRef.current = Date.now();
		running.value = true;
	}

	// End Session tapped: pause timer and open summary dialog.
	function handleStopClick() {
		if (sessionId.value == null) return;
		const now = Date.now();
		if (segmentStartRef.current !== null) {
			accumulatedRef.current += Math.floor(
				(now - segmentStartRef.current) / 1000,
			);
		}
		elapsed.value = accumulatedRef.current;
		segmentStartRef.current = null;
		running.value = false;
		completedAtRef.current = new Date(now);
		summaryElapsed.value = accumulatedRef.current;
		// Prefill notes with the bouldering summary so the user can review and edit.
		if (
			activity.value.toLowerCase() === "bouldering" &&
			bouldEntries.value.length > 0
		) {
			const summary = serializeBoulderingEntries(bouldEntries.value);
			notes.value = [notes.value.trim(), summary].filter(Boolean).join("\n\n");
		}
		showSummary.value = true;
	}

	// Cancel from summary dialog: resume timer.
	function handleSummaryCancel() {
		showSummary.value = false;
		segmentStartRef.current = Date.now();
		running.value = true;
		completedAtRef.current = null;
		saveError.value = "";
	}

	// Abort Session: delete the server record, clear local state, navigate away.
	// Throws on failure so ConfirmDialog can display the error.
	async function handleAbort() {
		const r = await apiFetch(`/api/sessions/${sessionId.value}`, {
			method: "DELETE",
		});
		if (!r.ok) throw new Error("Failed to discard session");
		localStorage.removeItem("cove_active_workout_session");
		route("/sessions");
	}

	// Save Session: patch with completed_at, duration, notes, effort, then navigate.
	// Program name and structure are already up-to-date on the server (set on POST
	// and updated via PATCH on each mid-session add), so they are omitted here.
	async function handleSave() {
		if (sessionId.value == null) return;
		saving.value = true;
		saveError.value = "";
		try {
			const body = {
				completed_at: completedAtRef.current.toISOString(),
				duration_s: summaryElapsed.value,
				session_notes: notes.value || null,
				perceived_effort: perceivedEffort.value,
				activity: activity.value || null,
			};
			const r = await apiFetch(`/api/sessions/${sessionId.value}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			if (!r.ok) throw new Error("Failed to save session");
			localStorage.removeItem("cove_active_workout_session");
			// Completed sessions sync on end; open ones are never sent.
			syncHealthConnectQuietly();
			route(`/sessions/${sessionId.value}`);
		} catch (err) {
			saving.value = false;
			saveError.value = err.message;
		}
	}

	// Add a program to the active session mid-workout.
	// Fetches the selected program, appends it to the local render list, and
	// PATCHes the session with accumulated program name and structure.
	async function handleAddProgram() {
		const pid = addProgramId.value;
		if (!pid || !sessionId.value) return;
		addingProgram.value = true;
		addProgramError.value = "";
		try {
			const r = await apiFetch(`/api/programs/${pid}`);
			if (!r.ok) throw new Error("Failed to load program");
			const prog = await r.json();

			const allPrograms = [...sessionPrograms.value, prog];
			const accName = allPrograms.map((p) => p.name).join(", ");
			const accStructure = allPrograms
				.map((p) => p.structure)
				.filter(Boolean)
				.join("\n\n");

			const patch = { program_name: accName };
			if (accStructure) patch.program_structure = accStructure;

			const pr = await apiFetch(`/api/sessions/${sessionId.value}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(patch),
			});
			if (!pr.ok) throw new Error("Failed to update session");

			sessionPrograms.value = allPrograms;
			addProgramId.value = "";
			addProgramDialog.hide();
		} catch (err) {
			addProgramError.value = err.message;
		} finally {
			addingProgram.value = false;
		}
	}

	const notStarted = sessionId.value == null;
	const started = sessionId.value != null;

	const programOptions = programs.value.map((p) => ({
		value: String(p.id),
		label: p.name,
	}));

	// Accumulated program name across all session programs (for summary dialog).
	const accumulatedProgramName =
		sessionPrograms.value.length > 0
			? sessionPrograms.value.map((p) => p.name).join(", ")
			: null;

	return (
		<>
			<div class="page-fixed" style={{ background: "var(--color-bg)" }}>
				{/* Timer zone — flex-none so it never scrolls or shrinks */}
				<div
					class="relative flex-none flex flex-col gap-4 px-4 py-5 border-b"
					style={{
						background: "var(--color-surface)",
						borderColor: "var(--color-border)",
					}}
				>
					{/* Controls */}
					<div class="flex w-full max-w-xs mx-auto justify-evenly">
						{/* Three fixed icon slots so nothing shifts on start/pause/resume. */}
						<Button
							variant={notStarted ? "primary" : "outline"}
							size="icon-lg"
							aria-label={
								notStarted ? "Start" : running.value ? "Pause" : "Resume"
							}
							onClick={
								notStarted
									? handleStart
									: running.value
										? handlePause
										: handleResume
							}
							disabled={notStarted && saving.value}
						>
							{notStarted || !running.value ? (
								<Play size={20} aria-hidden="true" />
							) : (
								<Pause size={20} aria-hidden="true" />
							)}
						</Button>
						<Button
							variant="destructive"
							size="icon-lg"
							aria-label="End Session"
							title="End session"
							onClick={handleStopClick}
							disabled={notStarted || saving.value}
						>
							<Square size={18} aria-hidden="true" />
						</Button>
						<Button
							variant={guide.value ? "primary" : "outline"}
							size="icon-lg"
							aria-label="Guide"
							title="Guide: countdown follows the checklist"
							aria-pressed={guide.value}
							disabled={notStarted}
							onClick={() => {
								guide.value = !guide.value;
								// A fresh guide waits for a tap on the countdown row to
								// start. Off is a clean slate.
								guidePaused.value = guide.value;
								guideReady.value = guide.value;
							}}
						>
							<Timer size={20} aria-hidden="true" />
						</Button>
						<Button
							variant={
								loadSource.state.value === LOAD_STATE.CONNECTED
									? "primary"
									: "outline"
							}
							size="icon-lg"
							aria-label="Tindeq"
							title={
								loadLinked ? "Disconnect Tindeq" : "Connect Tindeq Progressor"
							}
							aria-pressed={loadLinked}
							onClick={() =>
								loadLinked ? loadSource.disconnect() : loadSource.connect()
							}
						>
							{loadSource.state.value === LOAD_STATE.CONNECTED ? (
								<BluetoothConnected size={20} aria-hidden="true" />
							) : (
								<Bluetooth size={20} aria-hidden="true" />
							)}
						</Button>
					</div>
					{notStarted && saveError.value && (
						<p
							class="text-sm text-center"
							style={{ color: "var(--color-error)" }}
						>
							{saveError.value}
						</p>
					)}

					{/* Elapsed time */}
					<div class="flex flex-col items-center">
						<output
							class="font-mono text-5xl font-semibold tabular-nums tracking-tight"
							style={{ color: "var(--color-text)", display: "block" }}
							aria-live="polite"
							aria-label={`Elapsed time ${formatElapsed(elapsed.value)}`}
						>
							{formatElapsed(elapsed.value)}
						</output>
					</div>

					<LoadReadout source={loadSource} />
					<LoadMeter
						source={loadSource}
						snapshot={loadHold.snapshot}
						unit={fitnessWeightUnit}
					/>

					{started && guide.value && (
						<GuideCountdown
							remaining={holdActive ? loadHold.remaining : guideTimer.remaining}
							durationS={
								holdActive ? currentInfo.durationS : guideTimer.durationS
							}
							caption={currentInfo ? currentInfo.label : "Done"}
							paused={!running.value}
							ready={guideReady.value}
							guidePaused={guidePaused.value}
							onTogglePause={() => {
								guideReady.value = false;
								guidePaused.value = !guidePaused.value;
							}}
							gate={holdActive ? loadHold.gate : undefined}
						/>
					)}
				</div>

				{/*
				 * Scrollable content zone — flex-1 min-h-0 overflow-y-auto is the
				 * scroll container. CheckList sticky headers use sticky top-0 which
				 * sticks them to the top of this div (visually just below the timer).
				 */}
				<div
					ref={scrollRef}
					class="flex-1 min-h-0 overflow-y-auto"
					style={{ touchAction: "pan-y" }}
				>
					<div class="page-content">
						{/* Program selector — only shown before session starts */}
						{notStarted && (
							<div class="flex flex-col gap-2">
								<Combobox
									label="Program (optional)"
									value={selectedProgramId.value}
									onChange={(v) => {
										selectedProgramId.value = v;
									}}
									options={[
										{ value: "", label: "No program" },
										...programOptions,
									]}
									placeholder="Select a program…"
								/>
								<ActivityPicker
									value={activity.value || null}
									onChange={(v) => {
										activity.value = v;
									}}
								/>
							</div>
						)}

						{/* Bouldering tracker — visible once session is running with bouldering activity */}
						{started && activity.value.toLowerCase() === "bouldering" && (
							<BoulderingTracker entriesSignal={bouldEntries} />
						)}

						{/* Program tracker — one CheckList per program in the session */}
						{started && sessionPrograms.value.length > 0 && (
							<div class="flex flex-col gap-4">
								{sessionPrograms.value.map((prog, pi) => (
									<div key={pi} class="flex flex-col gap-2">
										{sessionPrograms.value.length > 1 && (
											<p
												class="text-xs font-medium uppercase tracking-wide px-1"
												style={{ color: "var(--color-muted)" }}
											>
												{prog.name}
											</p>
										)}
										<CheckList>
											{flattenProgram(prog).map(({ label, exercises }, i) => (
												<CheckListSection key={i} label={label}>
													{exercises.map((ex, j) => (
														<CheckListItem
															key={j}
															itemKey={`${pi}-${i}-${j}`}
															active={currentKey === `${pi}-${i}-${j}`}
															checked={!!checkedItems.value[`${pi}-${i}-${j}`]}
															onCheckedChange={(v) => {
																const key = `${pi}-${i}-${j}`;
																const next = { ...checkedItems.value };
																if (v) next[key] = true;
																else delete next[key];
																checkedItems.value = next;
															}}
															subtitle={formatSubtitle(ex, fitnessWeightUnit)}
														>
															{formatLabel(ex)}
														</CheckListItem>
													))}
												</CheckListSection>
											))}
										</CheckList>
									</div>
								))}
							</div>
						)}

						{/* Add Program — visible once session is running */}
						{started && (
							<Button
								variant="outline"
								size="sm"
								onClick={addProgramDialog.show}
							>
								+ Add Program
							</Button>
						)}

						{/* Notes */}
						<TextField
							id="session-notes"
							label="Notes"
							multiline
							value={notes.value}
							onInput={(e) => {
								notes.value = e.target.value;
							}}
							placeholder="What are you working on today?"
							rows={12}
							class="resize-y"
						/>
					</div>
				</div>
			</div>

			<SessionSummaryDialog
				openSignal={showSummary}
				completedAt={completedAtRef.current}
				elapsed={summaryElapsed.value}
				programName={accumulatedProgramName}
				notesSignal={notes}
				effortSignal={perceivedEffort}
				activitySignal={activity}
				saving={saving.value}
				saveError={saveError.value}
				onCancel={handleSummaryCancel}
				onDiscard={abortDialog.show}
				onSave={handleSave}
			/>

			{/* Add Program dialog */}
			<Dialog
				openSignal={addProgramDialog.open}
				onOpenChange={(v) => {
					if (!v) addProgramError.value = "";
				}}
			>
				<DialogContent>
					<DialogTitle>Add Program</DialogTitle>
					<div class="flex flex-col gap-4 mt-4">
						<Combobox
							label="Program"
							value={addProgramId.value}
							onChange={(v) => {
								addProgramId.value = v;
							}}
							options={programOptions}
							placeholder="Select a program…"
						/>
						{addProgramError.value && (
							<p class="text-sm" style={{ color: "var(--color-error)" }}>
								{addProgramError.value}
							</p>
						)}
						<div class="flex justify-end gap-2">
							<DialogClose>
								<Button variant="outline" size="sm">
									Cancel
								</Button>
							</DialogClose>
							<Button
								variant="primary"
								size="sm"
								disabled={!addProgramId.value || addingProgram.value}
								onClick={handleAddProgram}
							>
								Add
							</Button>
						</div>
					</div>
				</DialogContent>
			</Dialog>

			{/* Discard Session confirmation dialog */}
			<ConfirmDialog
				openSignal={abortDialog.open}
				title="Discard session?"
				description="This will permanently delete the session. This cannot be undone."
				confirmLabel="Discard"
				onConfirm={handleAbort}
			/>
		</>
	);
}
