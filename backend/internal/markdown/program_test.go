// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

package markdown_test

import (
	"strings"
	"testing"

	"github.com/gosusnp/cove/backend/internal/domain"
	"github.com/gosusnp/cove/backend/internal/markdown"
)

func ptr[T any](v T) *T { return &v }

func TestProgramLiteResult_PrivateNoActivity(t *testing.T) {
	p := &domain.ProgramLite{ID: domain.ProgramID(5), Name: "Push Day", IsPublic: false}
	got := markdown.ProgramLiteResult(p)
	if !strings.Contains(got, "Push Day") {
		t.Errorf("expected name in output, got: %q", got)
	}
	if !strings.Contains(got, "5") {
		t.Errorf("expected id in output, got: %q", got)
	}
	if !strings.Contains(got, "private") {
		t.Errorf("expected private visibility, got: %q", got)
	}
}

func TestProgramLiteResult_PublicWithActivity(t *testing.T) {
	p := &domain.ProgramLite{ID: domain.ProgramID(7), Name: "Strength", IsPublic: true, Activity: ptr("weightlifting")}
	got := markdown.ProgramLiteResult(p)
	if !strings.Contains(got, "public") {
		t.Errorf("expected public visibility, got: %q", got)
	}
	if !strings.Contains(got, "weightlifting") {
		t.Errorf("expected activity in output, got: %q", got)
	}
}

func TestProgramFull_HeaderAndStructure(t *testing.T) {
	p := &domain.Program{
		ID:       domain.ProgramID(1),
		Name:     "Full Body",
		IsPublic: false,
		Sets: []domain.ProgramSet{
			{ID: 1, Name: ptr("A"), Rounds: 3,
				Exercises: []domain.ProgramExercise{{Name: "Squat", TargetReps: ptr(5)}},
			},
		},
	}
	got := markdown.ProgramFull(p)
	if !strings.Contains(got, "# Full Body") {
		t.Errorf("expected h1 header, got: %q", got)
	}
	if !strings.Contains(got, "private") {
		t.Errorf("expected visibility, got: %q", got)
	}
	if !strings.Contains(got, "## A") {
		t.Errorf("expected set heading, got: %q", got)
	}
	if !strings.Contains(got, "Squat") {
		t.Errorf("expected exercise, got: %q", got)
	}
}

func TestProgramFull_WithDescriptionAndActivity(t *testing.T) {
	p := &domain.Program{
		ID:          domain.ProgramID(2),
		Name:        "Cardio",
		IsPublic:    true,
		Activity:    ptr("running"),
		Description: ptr("Aerobic base building"),
	}
	got := markdown.ProgramFull(p)
	if !strings.Contains(got, "running") {
		t.Errorf("expected activity, got: %q", got)
	}
	if !strings.Contains(got, "Aerobic base building") {
		t.Errorf("expected description, got: %q", got)
	}
}

func TestProgramList_Empty(t *testing.T) {
	got := markdown.ProgramList(nil)
	if !strings.Contains(got, "No programs found") {
		t.Errorf("expected empty message, got: %q", got)
	}
}

func TestProgramList_Multiple(t *testing.T) {
	ps := []domain.ProgramLite{
		{ID: domain.ProgramID(1), Name: "Push", IsPublic: false},
		{ID: domain.ProgramID(2), Name: "Pull", IsPublic: true, Activity: ptr("strength")},
	}
	got := markdown.ProgramList(ps)
	if !strings.Contains(got, "Push") || !strings.Contains(got, "Pull") {
		t.Errorf("expected both programs, got: %q", got)
	}
	if !strings.Contains(got, "strength") {
		t.Errorf("expected activity for Pull, got: %q", got)
	}
}

func TestProgram_NoSets(t *testing.T) {
	p := &domain.Program{Name: "Rest Day"}
	got := markdown.Program(p)
	if got != "" {
		t.Errorf("expected empty string for program with no sets, got: %q", got)
	}
}

func TestProgram_WithDescription(t *testing.T) {
	p := &domain.Program{
		Name:        "Push Day",
		Description: ptr("Upper body push focus."),
		Sets: []domain.ProgramSet{
			{ID: 1, Name: ptr("Set 1"), Rounds: 3},
		},
	}
	got := markdown.Program(p)
	if strings.Contains(got, "Push Day") {
		t.Errorf("expected program name to be excluded, got: %q", got)
	}
	if strings.Contains(got, "Upper body push focus.") {
		t.Errorf("expected description to be excluded, got: %q", got)
	}
	if !strings.Contains(got, "## Set 1") {
		t.Errorf("expected structure in output, got: %q", got)
	}
}

func TestProgram_SetHeading_Named(t *testing.T) {
	p := &domain.Program{
		Name: "Full Body",
		Sets: []domain.ProgramSet{
			{ID: 1, Name: ptr("A"), Rounds: 3, IntraSetRestSeconds: ptr(90)},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "## A (id 1 · 3 rounds · 90s rest)") {
		t.Errorf("expected named set heading, got: %q", got)
	}
}

func TestProgram_SetHeading_Unnamed(t *testing.T) {
	p := &domain.Program{
		Name: "Full Body",
		Sets: []domain.ProgramSet{
			{ID: 2, Rounds: 4},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "## Set 2 (id 2 · 4 rounds)") {
		t.Errorf("expected unnamed set heading with ID, got: %q", got)
	}
}

func TestProgram_SetHeading_NoRest(t *testing.T) {
	p := &domain.Program{
		Name: "Full Body",
		Sets: []domain.ProgramSet{
			{ID: 1, Name: ptr("B"), Rounds: 2},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "## B (id 1 · 2 rounds)") {
		t.Errorf("expected no rest in heading when unset, got: %q", got)
	}
}

func TestProgram_ExerciseLine_AllFields(t *testing.T) {
	p := &domain.Program{
		Name: "Strength",
		Sets: []domain.ProgramSet{
			{
				ID:     1,
				Rounds: 3,
				Exercises: []domain.ProgramExercise{
					{
						ID:                    7,
						Name:                  "Bench Press",
						Laterality:            ptr("bilateral"),
						TargetReps:            ptr(8),
						TargetDurationSeconds: nil,
						TargetWeight:          ptr(80.0),
					},
				},
			},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "- Bench Press (id 7) — bilateral · 8 reps · +80kg") {
		t.Errorf("unexpected exercise line, got: %q", got)
	}
}

func TestProgram_ExerciseLine_ExplicitPoundUnit(t *testing.T) {
	u := domain.UnitPound
	p := &domain.Program{
		Name: "Strength",
		Sets: []domain.ProgramSet{
			{
				ID:     1,
				Rounds: 3,
				Exercises: []domain.ProgramExercise{
					{
						Name:         "Bench Press",
						TargetReps:   ptr(5),
						TargetWeight: ptr(62.5),
						WeightUnit:   &u,
					},
				},
			},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "+62.5lb") {
		t.Errorf("expected +62.5lb in output, got: %q", got)
	}
}

func TestProgram_ExerciseLine_DurationOnly(t *testing.T) {
	p := &domain.Program{
		Name: "Cardio",
		Sets: []domain.ProgramSet{
			{
				ID:     1,
				Rounds: 1,
				Exercises: []domain.ProgramExercise{
					{ID: 8, Name: "Plank", TargetDurationSeconds: ptr(60)},
				},
			},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "- Plank (id 8) — 60s") {
		t.Errorf("unexpected duration-only exercise line, got: %q", got)
	}
	if strings.Contains(got, "bodyweight") {
		t.Errorf("expected no bodyweight label, got: %q", got)
	}
}

func TestProgram_ExerciseLine_AssistedWeight(t *testing.T) {
	p := &domain.Program{
		Name: "Strength",
		Sets: []domain.ProgramSet{
			{
				ID:     1,
				Rounds: 3,
				Exercises: []domain.ProgramExercise{
					{Name: "Pull-up", TargetReps: ptr(10), TargetWeight: ptr(-10.0)},
				},
			},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "-10kg (assisted)") {
		t.Errorf("expected assisted weight label, got: %q", got)
	}
}

func TestProgram_ExerciseLine_NoDetails(t *testing.T) {
	p := &domain.Program{
		Name: "Conditioning",
		Sets: []domain.ProgramSet{
			{
				ID:     1,
				Rounds: 1,
				Exercises: []domain.ProgramExercise{
					{ID: 9, Name: "Wrist Roller"},
				},
			},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "- Wrist Roller (id 9)\n") {
		t.Errorf("expected no em dash when no details, got: %q", got)
	}
}

func TestProgram_ExerciseLine_Bodyweight(t *testing.T) {
	p := &domain.Program{
		Name: "Calisthenics",
		Sets: []domain.ProgramSet{
			{
				ID:     1,
				Rounds: 3,
				Exercises: []domain.ProgramExercise{
					{ID: 10, Name: "Push-up", TargetReps: ptr(20)},
				},
			},
		},
	}
	got := markdown.Program(p)
	if strings.Contains(got, "bodyweight") {
		t.Errorf("expected no bodyweight label for nil weight, got: %q", got)
	}
	if !strings.Contains(got, "- Push-up (id 10) — 20 reps") {
		t.Errorf("expected exercise without weight label, got: %q", got)
	}
}

func TestProgram_MultipleSetsAndExercises(t *testing.T) {
	p := &domain.Program{
		Name: "Push/Pull",
		Sets: []domain.ProgramSet{
			{
				ID: 1, Name: ptr("Push"), Rounds: 3,
				Exercises: []domain.ProgramExercise{
					{Name: "Bench Press", TargetReps: ptr(8), TargetWeight: ptr(80.0)},
					{Name: "Overhead Press", TargetReps: ptr(10), TargetWeight: ptr(50.0)},
				},
			},
			{
				ID: 2, Name: ptr("Pull"), Rounds: 3,
				Exercises: []domain.ProgramExercise{
					{Name: "Barbell Row", TargetReps: ptr(8), TargetWeight: ptr(70.0)},
				},
			},
		},
	}
	got := markdown.Program(p)
	if !strings.Contains(got, "## Push") {
		t.Errorf("expected Push set heading, got: %q", got)
	}
	if !strings.Contains(got, "## Pull") {
		t.Errorf("expected Pull set heading, got: %q", got)
	}
	if !strings.Contains(got, "Bench Press") || !strings.Contains(got, "Barbell Row") {
		t.Errorf("expected both exercises, got: %q", got)
	}
}

func TestProgramFull_IncludesSetAndExerciseIDs(t *testing.T) {
	u := domain.UnitPound
	p := &domain.Program{
		ID:   3,
		Name: "Strength",
		Sets: []domain.ProgramSet{
			{
				ID: 42, Name: ptr("Main"), Rounds: 3,
				Exercises: []domain.ProgramExercise{
					{ID: 101, Name: "Squat", TargetReps: ptr(5), TargetWeight: ptr(135.0), WeightUnit: &u},
					{ID: 102, Name: "Pull-up", TargetReps: ptr(8), TargetWeight: ptr(-10.0)},
				},
			},
		},
	}
	got := markdown.ProgramFull(p)
	for _, want := range []string{
		"## Main (id 42 · 3 rounds)",
		"- Squat (id 101) — 5 reps · +135lb",
		"- Pull-up (id 102) — 8 reps · -10kg (assisted)",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("expected %q in output, got: %q", want, got)
		}
	}
}
