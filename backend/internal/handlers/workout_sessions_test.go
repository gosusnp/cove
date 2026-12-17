// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"testing"
	"time"

	"github.com/gosusnp/cove/backend/internal/domain"
	"github.com/gosusnp/cove/backend/internal/store"
	"github.com/gosusnp/cove/backend/internal/workers"
)

// mockJobClient is a test stub for SummaryJobClient.
type mockJobClient struct {
	dispatchFn func(ctx context.Context, sessionID int64, orgID, userID string) (string, error)
	statusFn   func(ctx context.Context, runID string, expectedSessionID int64) (string, error)
}

func (m *mockJobClient) RequestSummary(ctx context.Context, sessionID int64, orgID, userID string) (string, error) {
	return m.dispatchFn(ctx, sessionID, orgID, userID)
}

func (m *mockJobClient) GetSessionSummaryStatus(ctx context.Context, runID string, expectedSessionID int64) (string, error) {
	return m.statusFn(ctx, runID, expectedSessionID)
}

// sessionResp is used to decode workout session JSON responses in tests.
type sessionResp struct {
	ID               domain.WorkoutSessionID `json:"id"`
	Activity         *string                 `json:"activity,omitempty"`
	ProgramID        *domain.ProgramID       `json:"program_id,omitempty"`
	ProgramName      *string                 `json:"program_name,omitempty"`
	PerceivedEffort  *int                    `json:"perceived_effort,omitempty"`
	SessionNotes     *string                 `json:"session_notes,omitempty"`
	ProgramStructure *string                 `json:"program_structure,omitempty"`
	Labels           []string                `json:"labels"`
	HCExerciseType   *int                    `json:"hc_exercise_type"`
}

func TestWorkoutSessionHandler_Labels(t *testing.T) {
	t.Run("returns allowed labels", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodGet, "/api/sessions/labels", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got struct {
			Labels []string `json:"labels"`
		}
		DecodeJSON(t, w, &got)
		want := []string{"routine", "deload", "recovery"}
		if !slices.Equal(got.Labels, want) {
			t.Errorf("got labels %v, want %v", got.Labels, want)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		r := httptest.NewRequest(http.MethodGet, "/api/sessions/labels", nil)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func TestWorkoutSessionHandler_List(t *testing.T) {
	t.Run("empty returns array not null", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodGet, "/api/sessions", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got []sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if got == nil {
			t.Error("got nil, want empty slice")
		}
	})

	t.Run("returns own sessions", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Run"
		done := time.Now()
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity, CompletedAt: &done})
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})

		r := app.AuthRequest(http.MethodGet, "/api/sessions", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got []sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if len(got) != 2 {
			t.Errorf("got %d sessions, want 2", len(got))
		}
	})

	t.Run("does not return other users sessions", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")
		activity := "Run"
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})

		r := app.AuthRequest(http.MethodGet, "/api/sessions", nil, u2)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got []sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if len(got) != 0 {
			t.Errorf("got %d sessions, want 0", len(got))
		}
	})

	t.Run("filters by date range", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Run"
		jan := time.Date(2026, 1, 15, 10, 0, 0, 0, time.UTC)
		feb := time.Date(2026, 2, 15, 10, 0, 0, 0, time.UTC)
		done := time.Now()
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity, StartedAt: &jan, CompletedAt: &done})
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity, StartedAt: &feb})

		r := app.AuthRequest(http.MethodGet, "/api/sessions?from=2026-02-01&to=2026-02-28", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got []sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if len(got) != 1 {
			t.Errorf("got %d sessions, want 1", len(got))
		}
	})

	t.Run("invalid from date returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodGet, "/api/sessions?from=not-a-date", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("invalid to date returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodGet, "/api/sessions?to=not-a-date", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		r := httptest.NewRequest(http.MethodGet, "/api/sessions", nil)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func TestWorkoutSessionHandler_Get(t *testing.T) {
	t.Run("found", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Swim"
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if got.Activity == nil || *got.Activity != activity {
			t.Errorf("got activity %v, want %q", got.Activity, activity)
		}
	})

	t.Run("not found", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodGet, "/api/sessions/999", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("invalid id", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodGet, "/api/sessions/abc", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("cannot access another user session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d", ws.ID), nil, u2)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		r := httptest.NewRequest(http.MethodGet, "/api/sessions/1", nil)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func TestWorkoutSessionHandler_Create(t *testing.T) {
	t.Run("creates session with activity", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{"activity": "Yoga"})
		r := app.AuthRequest(http.MethodPost, "/api/sessions", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusCreated {
			t.Errorf("got status %d, want %d", w.Code, http.StatusCreated)
		}
		var got sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if got.Activity == nil || *got.Activity != "Yoga" {
			t.Errorf("got activity %v, want %q", got.Activity, "Yoga")
		}
	})

	t.Run("creates session linked to a program", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		prog := app.SeedProgramForUser(context.Background(), "Strength", u1, o1)
		body := mustJSON(t, map[string]any{"program_id": int64(prog.ID), "program_name": prog.Name})
		r := app.AuthRequest(http.MethodPost, "/api/sessions", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusCreated {
			t.Errorf("got status %d, want %d", w.Code, http.StatusCreated)
		}
		var got sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if got.ProgramID == nil || *got.ProgramID != prog.ID {
			t.Errorf("got program_id %v, want %v", got.ProgramID, prog.ID)
		}
		if got.ProgramName == nil || *got.ProgramName != prog.Name {
			t.Errorf("got program_name %v, want %q", got.ProgramName, prog.Name)
		}
	})

	t.Run("creates session with labels", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{"labels": []string{"deload"}})
		r := app.AuthRequest(http.MethodPost, "/api/sessions", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusCreated {
			t.Errorf("got status %d, want %d", w.Code, http.StatusCreated)
		}
		var got sessionResp
		DecodeJSON(t, w, &got)
		if len(got.Labels) != 1 || got.Labels[0] != "deload" {
			t.Errorf("got labels %v, want [deload]", got.Labels)
		}
	})

	t.Run("invalid label returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{"labels": []string{"not-a-label"}})
		r := app.AuthRequest(http.MethodPost, "/api/sessions", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("creates freeform session with no body fields", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{})
		r := app.AuthRequest(http.MethodPost, "/api/sessions", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusCreated {
			t.Errorf("got status %d, want %d", w.Code, http.StatusCreated)
		}
	})

	t.Run("invalid body", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodPost, "/api/sessions", bytes.NewBufferString("not json"), u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("rejects a second open session with 409", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		body := mustJSON(t, map[string]any{})
		r := app.AuthRequest(http.MethodPost, "/api/sessions", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusConflict {
			t.Errorf("got status %d, want %d", w.Code, http.StatusConflict)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		body := mustJSON(t, map[string]any{})
		r := httptest.NewRequest(http.MethodPost, "/api/sessions", body)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func TestWorkoutSessionHandler_Replace(t *testing.T) {
	t.Run("replaces session fields", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Swim"
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})
		notes := "Great session"
		body := mustJSON(t, map[string]any{"activity": "Swim", "session_notes": notes, "updated_at": ws.UpdatedAt})
		r := app.AuthRequest(http.MethodPut, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if got.SessionNotes == nil || *got.SessionNotes != notes {
			t.Errorf("got notes %v, want %q", got.SessionNotes, notes)
		}
	})

	t.Run("not found", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{"updated_at": time.Now()})
		r := app.AuthRequest(http.MethodPut, "/api/sessions/999", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("invalid id", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{"updated_at": time.Now()})
		r := app.AuthRequest(http.MethodPut, "/api/sessions/abc", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("invalid body", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		r := app.AuthRequest(http.MethodPut, fmt.Sprintf("/api/sessions/%d", ws.ID), bytes.NewBufferString("not json"), u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("invalid label returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		body := mustJSON(t, map[string]any{"labels": []string{"invalid"}, "updated_at": ws.UpdatedAt})
		r := app.AuthRequest(http.MethodPut, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("cannot update another user session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		body := mustJSON(t, map[string]any{"updated_at": ws.UpdatedAt})
		r := app.AuthRequest(http.MethodPut, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u2)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		body := mustJSON(t, map[string]any{})
		r := httptest.NewRequest(http.MethodPut, "/api/sessions/1", body)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func TestWorkoutSessionHandler_Patch(t *testing.T) {
	t.Run("updates a single field without affecting others", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Run"
		effort := 7
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{
			Activity: &activity,
			SensitiveData: domain.SessionSensitiveData{
				PerceivedEffort: &effort,
			},
		})
		notes := "Felt great"
		body := mustJSON(t, map[string]any{"session_notes": notes, "updated_at": ws.UpdatedAt})
		r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got sessionResp
		if err := json.NewDecoder(w.Body).Decode(&got); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if got.SessionNotes == nil || *got.SessionNotes != notes {
			t.Errorf("got notes %v, want %q", got.SessionNotes, notes)
		}
		if got.Activity == nil || *got.Activity != activity {
			t.Errorf("got activity %v, want %q — field should be preserved", got.Activity, activity)
		}
		if got.PerceivedEffort == nil || *got.PerceivedEffort != effort {
			t.Errorf("got perceived_effort %v, want %d — field should be preserved", got.PerceivedEffort, effort)
		}
	})

	t.Run("not found", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{"updated_at": time.Now()})
		r := app.AuthRequest(http.MethodPatch, "/api/sessions/999", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("invalid id", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{"updated_at": time.Now()})
		r := app.AuthRequest(http.MethodPatch, "/api/sessions/abc", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("invalid body", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), bytes.NewBufferString("not json"), u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("cannot patch another user session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		body := mustJSON(t, map[string]any{"updated_at": ws.UpdatedAt})
		r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u2)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("patches labels without affecting other fields", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Run"
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})
		body := mustJSON(t, map[string]any{"labels": []string{"deload", "recovery"}})
		r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got sessionResp
		DecodeJSON(t, w, &got)
		if len(got.Labels) != 2 {
			t.Errorf("got labels %v, want [deload recovery]", got.Labels)
		}
		if got.Activity == nil || *got.Activity != activity {
			t.Errorf("activity should be preserved, got %v", got.Activity)
		}
	})

	t.Run("invalid label returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		body := mustJSON(t, map[string]any{"labels": []string{"not-a-label"}})
		r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("optimistic locking is optional", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		// Omitting updated_at should succeed ("last write wins").
		body := mustJSON(t, map[string]any{"activity": "Yoga"})
		r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("omitted: got status %d, want %d", w.Code, http.StatusOK)
		}
	})

	t.Run("conflict when updated_at is provided but stale", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		// First update to move the timestamp.
		body1 := mustJSON(t, map[string]any{"activity": "Yoga", "updated_at": ws.UpdatedAt})
		r1 := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body1, u1)
		w1 := app.Do(r1)
		if w1.Code != http.StatusOK {
			t.Fatalf("setup: got status %d, want %d", w1.Code, http.StatusOK)
		}

		// Second update using the OLD timestamp should fail.
		body2 := mustJSON(t, map[string]any{"activity": "Swim", "updated_at": ws.UpdatedAt})
		r2 := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body2, u1)
		w2 := app.Do(r2)

		if w2.Code != http.StatusConflict {
			t.Errorf("stale: got status %d, want %d", w2.Code, http.StatusConflict)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		body := mustJSON(t, map[string]any{})
		r := httptest.NewRequest(http.MethodPatch, "/api/sessions/1", body)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func TestWorkoutSessionHandler_Delete(t *testing.T) {
	t.Run("deletes own session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodDelete, fmt.Sprintf("/api/sessions/%d", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusNoContent {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNoContent)
		}

		// Verify the session is gone.
		r2 := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d", ws.ID), nil, u1)
		w2 := app.Do(r2)
		if w2.Code != http.StatusNotFound {
			t.Errorf("after delete: got status %d, want %d", w2.Code, http.StatusNotFound)
		}
	})

	t.Run("not found", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodDelete, "/api/sessions/999", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("invalid id", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodDelete, "/api/sessions/abc", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("cannot delete another user session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodDelete, fmt.Sprintf("/api/sessions/%d", ws.ID), nil, u2)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		r := httptest.NewRequest(http.MethodDelete, "/api/sessions/1", nil)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func mustJSON(t *testing.T, v any) *bytes.Buffer {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return bytes.NewBuffer(b)
}

func TestWorkoutSessionHandler_List_UpdatedSince(t *testing.T) {
	t.Run("returns sessions updated after the given timestamp", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Run"
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})

		future := ws.UpdatedAt.Add(time.Second).Format(time.RFC3339)
		r := app.AuthRequest(http.MethodGet, "/api/sessions?updated_since="+future, nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got []sessionResp
		DecodeJSON(t, w, &got)
		if len(got) != 0 {
			t.Errorf("got %d sessions, want 0 (session predates updated_since)", len(got))
		}
	})

	t.Run("returns sessions when updated_since is before updated_at", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Run"
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})

		past := ws.UpdatedAt.Add(-time.Second).Format(time.RFC3339)
		r := app.AuthRequest(http.MethodGet, "/api/sessions?updated_since="+past, nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got []sessionResp
		DecodeJSON(t, w, &got)
		if len(got) != 1 {
			t.Errorf("got %d sessions, want 1", len(got))
		}
	})

	t.Run("includes the Health Connect exercise type", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		activity := "Weightlifting"
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{Activity: &activity})

		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions", nil, u1))

		var got []sessionResp
		DecodeJSON(t, w, &got)
		if len(got) != 1 || got[0].HCExerciseType == nil || *got[0].HCExerciseType != 81 {
			t.Errorf("got %+v, want hc_exercise_type 81", got)
		}
	})

	t.Run("invalid updated_since returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodGet, "/api/sessions?updated_since=not-a-timestamp", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})
}

func TestWorkoutSessionHandler_UpsertHealthConnect(t *testing.T) {
	t.Run("rejects an open import while the user has an open session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		body := mustJSON(t, map[string]any{"activity": "Run"})
		r := app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-open", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusConflict {
			t.Errorf("got status %d, want %d", w.Code, http.StatusConflict)
		}
	})

	t.Run("creates a new session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := mustJSON(t, map[string]any{
			"activity":        "Weightlifting",
			"duration_s":      3600,
			"source_activity": "EXERCISE_TYPE_WEIGHT_TRAINING",
		})
		r := app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-uuid-abc", body, u1)
		w := app.Do(r)

		if w.Code != http.StatusCreated {
			t.Errorf("got status %d, want %d", w.Code, http.StatusCreated)
		}
		var got struct {
			Activity        *string `json:"activity"`
			Source          string  `json:"source"`
			SourceActivity  *string `json:"source_activity"`
			HealthConnectID *string `json:"health_connect_id"`
		}
		DecodeJSON(t, w, &got)
		if got.Activity == nil || *got.Activity != "Weightlifting" {
			t.Errorf("got activity %v, want Weightlifting", got.Activity)
		}
		if got.Source != "health_connect" {
			t.Errorf("got source %q, want health_connect", got.Source)
		}
		if got.SourceActivity == nil || *got.SourceActivity != "EXERCISE_TYPE_WEIGHT_TRAINING" {
			t.Errorf("got source_activity %v, want EXERCISE_TYPE_WEIGHT_TRAINING", got.SourceActivity)
		}
		if got.HealthConnectID == nil || *got.HealthConnectID != "hc-uuid-abc" {
			t.Errorf("got health_connect_id %v, want hc-uuid-abc", got.HealthConnectID)
		}
	})

	t.Run("updates existing session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")

		body1 := mustJSON(t, map[string]any{"activity": "Run"})
		r1 := app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-uuid-def", body1, u1)
		w1 := app.Do(r1)
		if w1.Code != http.StatusCreated {
			t.Fatalf("create: got status %d, want 201", w1.Code)
		}

		body2 := mustJSON(t, map[string]any{"activity": "Cycling", "duration_s": 7200})
		r2 := app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-uuid-def", body2, u1)
		w2 := app.Do(r2)

		if w2.Code != http.StatusOK {
			t.Errorf("update: got status %d, want 200", w2.Code)
		}
		var got struct {
			Activity  *string `json:"activity"`
			DurationS *int    `json:"duration_s"`
			Source    string  `json:"source"`
		}
		DecodeJSON(t, w2, &got)
		if got.Activity == nil || *got.Activity != "Cycling" {
			t.Errorf("got activity %v, want Cycling", got.Activity)
		}
		if got.DurationS == nil || *got.DurationS != 7200 {
			t.Errorf("got duration_s %v, want 7200", got.DurationS)
		}
		if got.Source != "health_connect" {
			t.Errorf("source changed on update: got %q, want health_connect", got.Source)
		}
	})

	t.Run("maps hc_exercise_type to a Cove activity", func(t *testing.T) {
		cases := []struct {
			name string
			body map[string]any
			want string
		}{
			{"mapped type", map[string]any{"hc_exercise_type": 51}, "Climbing"},
			{"unmapped type", map[string]any{"hc_exercise_type": 9999}, "Workout"},
			{"other workout", map[string]any{"hc_exercise_type": 0}, "Workout"},
			{"explicit activity wins", map[string]any{"hc_exercise_type": 51, "activity": "Bouldering"}, "Bouldering"},
		}
		for i, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				app := NewTestApp(t)
				u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
				r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/health-connect/hc-map-%d", i), mustJSON(t, tc.body), u1)
				w := app.Do(r)
				if w.Code != http.StatusCreated {
					t.Fatalf("got status %d, want %d", w.Code, http.StatusCreated)
				}
				var got struct {
					Activity *string `json:"activity"`
				}
				DecodeJSON(t, w, &got)
				if got.Activity == nil || *got.Activity != tc.want {
					t.Errorf("got activity %v, want %q", got.Activity, tc.want)
				}
			})
		}
	})

	t.Run("re-sync keeps an activity the user edited", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		hcPath := "/api/sessions/health-connect/hc-edit"

		w := app.Do(app.AuthRequest(http.MethodPatch, hcPath, mustJSON(t, map[string]any{"hc_exercise_type": 51}), u1))
		if w.Code != http.StatusCreated {
			t.Fatalf("import: got status %d, want %d", w.Code, http.StatusCreated)
		}
		var created struct {
			ID int64 `json:"id"`
		}
		DecodeJSON(t, w, &created)

		w = app.Do(app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", created.ID), mustJSON(t, map[string]any{"activity": "Bouldering"}), u1))
		if w.Code != http.StatusOK {
			t.Fatalf("rename: got status %d, want %d", w.Code, http.StatusOK)
		}

		activityAfter := func(body map[string]any) string {
			t.Helper()
			w := app.Do(app.AuthRequest(http.MethodPatch, hcPath, mustJSON(t, body), u1))
			if w.Code != http.StatusOK {
				t.Fatalf("resend: got status %d, want %d", w.Code, http.StatusOK)
			}
			var got struct {
				Activity *string `json:"activity"`
			}
			DecodeJSON(t, w, &got)
			if got.Activity == nil {
				return ""
			}
			return *got.Activity
		}

		if got := activityAfter(map[string]any{"hc_exercise_type": 51}); got != "Bouldering" {
			t.Errorf("same type: got activity %q, want Bouldering", got)
		}
		if got := activityAfter(map[string]any{"hc_exercise_type": 0}); got != "Bouldering" {
			t.Errorf("other workout: got activity %q, want Bouldering", got)
		}
		if got := activityAfter(map[string]any{"hc_exercise_type": 56}); got != "Bouldering" {
			t.Errorf("changed type: got activity %q, want Bouldering", got)
		}
		if got := activityAfter(map[string]any{"hc_exercise_type": 56, "activity": "Run"}); got != "Run" {
			t.Errorf("explicit activity: got %q, want Run", got)
		}
	})

	t.Run("re-sync keeps notes and takes updated times from the source", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		hcPath := "/api/sessions/health-connect/hc-notes"
		start := time.Date(2026, 12, 1, 18, 0, 0, 0, time.UTC)

		w := app.Do(app.AuthRequest(http.MethodPatch, hcPath, mustJSON(t, map[string]any{
			"hc_exercise_type": 51,
			"started_at":       start,
			"completed_at":     start.Add(30 * time.Minute),
			"duration_s":       1800,
		}), u1))
		if w.Code != http.StatusCreated {
			t.Fatalf("import: got status %d, want %d", w.Code, http.StatusCreated)
		}
		var created struct {
			ID int64 `json:"id"`
		}
		DecodeJSON(t, w, &created)

		notes := "Felt strong on the overhangs"
		w = app.Do(app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", created.ID), mustJSON(t, map[string]any{"session_notes": notes}), u1))
		if w.Code != http.StatusOK {
			t.Fatalf("add notes: got status %d, want %d", w.Code, http.StatusOK)
		}

		// The source app corrects both the start and the end time.
		newStart := start.Add(5 * time.Minute)
		newEnd := start.Add(45 * time.Minute)
		w = app.Do(app.AuthRequest(http.MethodPatch, hcPath, mustJSON(t, map[string]any{
			"hc_exercise_type": 51,
			"started_at":       newStart,
			"completed_at":     newEnd,
			"duration_s":       2400,
		}), u1))
		if w.Code != http.StatusOK {
			t.Fatalf("re-sync: got status %d, want %d", w.Code, http.StatusOK)
		}

		w = app.Do(app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d", created.ID), nil, u1))
		if w.Code != http.StatusOK {
			t.Fatalf("get: got status %d, want %d", w.Code, http.StatusOK)
		}
		var got struct {
			SessionNotes *string    `json:"session_notes"`
			StartedAt    *time.Time `json:"started_at"`
			CompletedAt  *time.Time `json:"completed_at"`
			DurationS    *int       `json:"duration_s"`
		}
		DecodeJSON(t, w, &got)
		if got.SessionNotes == nil || *got.SessionNotes != notes {
			t.Errorf("got notes %v, want %q", got.SessionNotes, notes)
		}
		if got.StartedAt == nil || !got.StartedAt.Equal(newStart) {
			t.Errorf("got started_at %v, want %v", got.StartedAt, newStart)
		}
		if got.CompletedAt == nil || !got.CompletedAt.Equal(newEnd) {
			t.Errorf("got completed_at %v, want %v", got.CompletedAt, newEnd)
		}
		if got.DurationS == nil || *got.DurationS != 2400 {
			t.Errorf("got duration_s %v, want 2400", got.DurationS)
		}
	})

	t.Run("re-sending the same record does not duplicate it", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		body := map[string]any{"hc_exercise_type": 56}
		for i, want := range []int{http.StatusCreated, http.StatusOK} {
			r := app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-dup", mustJSON(t, body), u1)
			if w := app.Do(r); w.Code != want {
				t.Fatalf("call %d: got status %d, want %d", i, w.Code, want)
			}
		}
		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions", nil, u1))
		var list []struct {
			ID int64 `json:"id"`
		}
		DecodeJSON(t, w, &list)
		if len(list) != 1 {
			t.Errorf("got %d sessions, want 1", len(list))
		}
	})

	t.Run("invalid body returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		r := app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-uuid-xyz",
			bytes.NewBufferString("not json"), u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		body := mustJSON(t, map[string]any{"activity": "Run"})
		r := httptest.NewRequest(http.MethodPatch, "/api/sessions/health-connect/hc-uuid-unauth", body)
		w := app.Do(r)

		if w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})

	t.Run("cannot access another users imported session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")

		body := mustJSON(t, map[string]any{"activity": "Run"})
		r1 := app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-uuid-rls", body, u1)
		w1 := app.Do(r1)
		if w1.Code != http.StatusCreated {
			t.Fatalf("create: got status %d, want 201", w1.Code)
		}
		var created struct {
			ID domain.WorkoutSessionID `json:"id"`
		}
		DecodeJSON(t, w1, &created)

		// u2 should not see the session u1 imported.
		r2 := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d", created.ID), nil, u2)
		w2 := app.Do(r2)
		if w2.Code != http.StatusNotFound {
			t.Errorf("RLS: got status %d, want %d", w2.Code, http.StatusNotFound)
		}
	})
}

func TestWorkoutSessionHandler_Patch_HealthConnectID(t *testing.T) {
	t.Run("stores health connect id", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		body := mustJSON(t, map[string]any{"health_connect_id": "hc-patch-uuid"})
		r := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got struct {
			HealthConnectID *string `json:"health_connect_id"`
		}
		DecodeJSON(t, w, &got)
		if got.HealthConnectID == nil || *got.HealthConnectID != "hc-patch-uuid" {
			t.Errorf("got health_connect_id %v, want hc-patch-uuid", got.HealthConnectID)
		}
	})

	t.Run("same value does not bump updated_at", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		// First patch — sets the value.
		body := mustJSON(t, map[string]any{"health_connect_id": "hc-noop-uuid"})
		r1 := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), body, u1)
		w1 := app.Do(r1)
		if w1.Code != http.StatusOK {
			t.Fatalf("first patch: got status %d", w1.Code)
		}
		var after1 struct {
			UpdatedAt time.Time `json:"updated_at"`
		}
		DecodeJSON(t, w1, &after1)

		// Second patch — same value, updated_at must not change.
		r2 := app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID),
			mustJSON(t, map[string]any{"health_connect_id": "hc-noop-uuid"}), u1)
		w2 := app.Do(r2)
		if w2.Code != http.StatusOK {
			t.Fatalf("second patch: got status %d", w2.Code)
		}
		var after2 struct {
			UpdatedAt time.Time `json:"updated_at"`
		}
		DecodeJSON(t, w2, &after2)
		if !after2.UpdatedAt.Equal(after1.UpdatedAt) {
			t.Errorf("noop: updated_at changed from %v to %v", after1.UpdatedAt, after2.UpdatedAt)
		}
	})
}

func TestWorkoutSessionHandler_TriggerSummary(t *testing.T) {
	t.Run("job client not configured returns 503", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodPost, fmt.Sprintf("/api/sessions/%d/summarize", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusServiceUnavailable {
			t.Errorf("got %d, want %d", w.Code, http.StatusServiceUnavailable)
		}
	})

	t.Run("invalid id returns 400", func(t *testing.T) {
		app := NewTestAppWithJobClient(t, &mockJobClient{})
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")

		r := app.AuthRequest(http.MethodPost, "/api/sessions/not-an-id/summarize", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("session not found returns 404", func(t *testing.T) {
		app := NewTestAppWithJobClient(t, &mockJobClient{})
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")

		r := app.AuthRequest(http.MethodPost, "/api/sessions/99999/summarize", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("job client error returns 500", func(t *testing.T) {
		d := &mockJobClient{
			dispatchFn: func(_ context.Context, _ int64, _, _ string) (string, error) {
				return "", errors.New("hatchet unavailable")
			},
		}
		app := NewTestAppWithJobClient(t, d)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodPost, fmt.Sprintf("/api/sessions/%d/summarize", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusInternalServerError {
			t.Errorf("got %d, want %d", w.Code, http.StatusInternalServerError)
		}
	})

	t.Run("happy path returns 202 with run_id", func(t *testing.T) {
		d := &mockJobClient{
			dispatchFn: func(_ context.Context, _ int64, _, _ string) (string, error) {
				return "run-abc-123", nil
			},
		}
		app := NewTestAppWithJobClient(t, d)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodPost, fmt.Sprintf("/api/sessions/%d/summarize", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusAccepted {
			t.Errorf("got %d, want %d", w.Code, http.StatusAccepted)
		}
		var got summarizeResponse
		DecodeJSON(t, w, &got)
		if got.RunID != "run-abc-123" {
			t.Errorf("got run_id %q, want %q", got.RunID, "run-abc-123")
		}
	})
}

func TestWorkoutSessionHandler_GetSummaryStatus(t *testing.T) {
	t.Run("job client not configured returns 503", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d/summarize?run_id=abc", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusServiceUnavailable {
			t.Errorf("got %d, want %d", w.Code, http.StatusServiceUnavailable)
		}
	})

	t.Run("invalid id returns 400", func(t *testing.T) {
		app := NewTestAppWithJobClient(t, &mockJobClient{})
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")

		r := app.AuthRequest(http.MethodGet, "/api/sessions/not-an-id/summarize?run_id=abc", nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("missing run_id returns 400", func(t *testing.T) {
		app := NewTestAppWithJobClient(t, &mockJobClient{})
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d/summarize", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusBadRequest {
			t.Errorf("got %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("run not found returns 404", func(t *testing.T) {
		d := &mockJobClient{
			statusFn: func(_ context.Context, _ string, _ int64) (string, error) {
				return "", workers.ErrRunNotFound
			},
		}
		app := NewTestAppWithJobClient(t, d)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d/summarize?run_id=gone", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusNotFound {
			t.Errorf("got %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("run session mismatch returns 403", func(t *testing.T) {
		d := &mockJobClient{
			statusFn: func(_ context.Context, _ string, _ int64) (string, error) {
				return "", workers.ErrRunSessionMismatch
			},
		}
		app := NewTestAppWithJobClient(t, d)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d/summarize?run_id=other", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusForbidden {
			t.Errorf("got %d, want %d", w.Code, http.StatusForbidden)
		}
	})

	t.Run("job client error returns 500", func(t *testing.T) {
		d := &mockJobClient{
			statusFn: func(_ context.Context, _ string, _ int64) (string, error) {
				return "", errors.New("hatchet unavailable")
			},
		}
		app := NewTestAppWithJobClient(t, d)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d/summarize?run_id=abc", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusInternalServerError {
			t.Errorf("got %d, want %d", w.Code, http.StatusInternalServerError)
		}
	})

	t.Run("happy path returns 200 with status", func(t *testing.T) {
		d := &mockJobClient{
			statusFn: func(_ context.Context, _ string, _ int64) (string, error) {
				return "RUNNING", nil
			},
		}
		app := NewTestAppWithJobClient(t, d)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})

		r := app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d/summarize?run_id=run-abc-123", ws.ID), nil, u1)
		w := app.Do(r)

		if w.Code != http.StatusOK {
			t.Errorf("got %d, want %d", w.Code, http.StatusOK)
		}
		var got summaryStatusResponse
		DecodeJSON(t, w, &got)
		if got.Status != "RUNNING" {
			t.Errorf("got status %q, want %q", got.Status, "RUNNING")
		}
	})
}

func TestWorkoutSessionHandler_DeleteHealthConnect(t *testing.T) {
	t.Run("deletes an imported session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		path := "/api/sessions/health-connect/hc-del"
		if w := app.Do(app.AuthRequest(http.MethodPatch, path, mustJSON(t, map[string]any{"hc_exercise_type": 56}), u1)); w.Code != http.StatusCreated {
			t.Fatalf("import: got status %d, want %d", w.Code, http.StatusCreated)
		}

		if w := app.Do(app.AuthRequest(http.MethodDelete, path, nil, u1)); w.Code != http.StatusNoContent {
			t.Fatalf("got status %d, want %d", w.Code, http.StatusNoContent)
		}
		var list []struct{}
		DecodeJSON(t, app.Do(app.AuthRequest(http.MethodGet, "/api/sessions", nil, u1)), &list)
		if len(list) != 0 {
			t.Errorf("got %d sessions after delete, want 0", len(list))
		}
	})

	t.Run("never deletes a Cove-authored session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		// Link the Cove session to a Health Connect record, as the export path does.
		hcID := "hc-linked"
		w := app.Do(app.AuthRequest(http.MethodPatch, fmt.Sprintf("/api/sessions/%d", ws.ID), mustJSON(t, map[string]any{"health_connect_id": hcID}), u1))
		if w.Code != http.StatusOK {
			t.Fatalf("link: got status %d, want %d", w.Code, http.StatusOK)
		}

		w = app.Do(app.AuthRequest(http.MethodDelete, "/api/sessions/health-connect/"+hcID, nil, u1))
		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
		w = app.Do(app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d", ws.ID), nil, u1))
		if w.Code != http.StatusOK {
			t.Errorf("Cove session was removed: got status %d, want %d", w.Code, http.StatusOK)
		}
	})

	t.Run("not found", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		w := app.Do(app.AuthRequest(http.MethodDelete, "/api/sessions/health-connect/missing", nil, u1))
		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("another user cannot delete it", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")
		path := "/api/sessions/health-connect/hc-owned"
		app.Do(app.AuthRequest(http.MethodPatch, path, mustJSON(t, map[string]any{"hc_exercise_type": 56}), u1))

		if w := app.Do(app.AuthRequest(http.MethodDelete, path, nil, u2)); w.Code != http.StatusNotFound {
			t.Errorf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
		var list []struct{}
		DecodeJSON(t, app.Do(app.AuthRequest(http.MethodGet, "/api/sessions", nil, u1)), &list)
		if len(list) != 1 {
			t.Errorf("owner has %d sessions, want 1", len(list))
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		r := httptest.NewRequest(http.MethodDelete, "/api/sessions/health-connect/hc-x", nil)
		if w := app.Do(r); w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}

func TestWorkoutSessionHandler_List_IncludeDeleted(t *testing.T) {
	type entry struct {
		ID        int64   `json:"id"`
		Deleted   bool    `json:"deleted"`
		DeletedAt *string `json:"deleted_at"`
	}
	since := func(d time.Duration) string {
		return url.QueryEscape(time.Now().Add(d).UTC().Format(time.RFC3339))
	}
	del := func(app *TestApp, u domain.UserID, id domain.WorkoutSessionID) {
		t.Helper()
		if w := app.Do(app.AuthRequest(http.MethodDelete, fmt.Sprintf("/api/sessions/%d", id), nil, u)); w.Code != http.StatusNoContent {
			t.Fatalf("delete: got status %d, want %d", w.Code, http.StatusNoContent)
		}
	}

	t.Run("returns a stub for a deleted session", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		del(app, u1, ws.ID)

		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(-time.Minute), nil, u1))
		if w.Code != http.StatusOK {
			t.Fatalf("got status %d, want %d", w.Code, http.StatusOK)
		}
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 1 || got[0].ID != int64(ws.ID) || !got[0].Deleted || got[0].DeletedAt == nil {
			t.Errorf("got %+v, want one deleted stub for session %d", got, ws.ID)
		}
	})

	t.Run("returns live sessions alongside stubs", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		completed := time.Now()
		gone := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{CompletedAt: &completed})
		live := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		del(app, u1, gone.ID)

		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(-time.Minute), nil, u1))
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 2 {
			t.Fatalf("got %d entries, want 2: %+v", len(got), got)
		}
		stubs, lives := 0, 0
		for _, e := range got {
			switch {
			case e.Deleted && e.ID == int64(gone.ID):
				stubs++
			case !e.Deleted && e.ID == int64(live.ID):
				lives++
			}
		}
		if stubs != 1 || lives != 1 {
			t.Errorf("got %+v, want one stub for %d and one live %d", got, gone.ID, live.ID)
		}
	})

	t.Run("omits tombstones older than updated_since", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		del(app, u1, ws.ID)

		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(time.Minute), nil, u1))
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 0 {
			t.Errorf("got %+v, want none", got)
		}
	})

	t.Run("default response is unchanged without the flag", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		del(app, u1, ws.ID)

		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?updated_since="+since(-time.Minute), nil, u1))
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 0 {
			t.Errorf("got %+v, want none", got)
		}
	})

	t.Run("deleting a missing session writes no tombstone", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		if w := app.Do(app.AuthRequest(http.MethodDelete, "/api/sessions/999999", nil, u1)); w.Code != http.StatusNotFound {
			t.Fatalf("got status %d, want %d", w.Code, http.StatusNotFound)
		}
		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(-time.Minute), nil, u1))
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 0 {
			t.Errorf("got %+v, want none", got)
		}
	})

	t.Run("hard deletes a Health Connect import with no tombstone", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		hcPath := "/api/sessions/health-connect/hc-hard"
		w := app.Do(app.AuthRequest(http.MethodPatch, hcPath, mustJSON(t, map[string]any{"hc_exercise_type": 56}), u1))
		if w.Code != http.StatusCreated {
			t.Fatalf("import: got status %d, want %d", w.Code, http.StatusCreated)
		}
		var imported struct {
			ID int64 `json:"id"`
		}
		DecodeJSON(t, w, &imported)

		if w := app.Do(app.AuthRequest(http.MethodDelete, hcPath, nil, u1)); w.Code != http.StatusNoContent {
			t.Fatalf("delete: got status %d, want %d", w.Code, http.StatusNoContent)
		}

		w = app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(-time.Minute), nil, u1))
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 0 {
			t.Errorf("got %+v, want no live session and no tombstone", got)
		}
		w = app.Do(app.AuthRequest(http.MethodGet, fmt.Sprintf("/api/sessions/%d", imported.ID), nil, u1))
		if w.Code != http.StatusNotFound {
			t.Errorf("got status %d after delete, want %d", w.Code, http.StatusNotFound)
		}
	})

	t.Run("deleting a Health Connect import by id writes no tombstone", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		w := app.Do(app.AuthRequest(http.MethodPatch, "/api/sessions/health-connect/hc-by-id", mustJSON(t, map[string]any{"hc_exercise_type": 56}), u1))
		if w.Code != http.StatusCreated {
			t.Fatalf("import: got status %d, want %d", w.Code, http.StatusCreated)
		}
		var imported struct {
			ID int64 `json:"id"`
		}
		DecodeJSON(t, w, &imported)

		w = app.Do(app.AuthRequest(http.MethodDelete, fmt.Sprintf("/api/sessions/%d", imported.ID), nil, u1))
		if w.Code != http.StatusNoContent {
			t.Fatalf("delete: got status %d, want %d", w.Code, http.StatusNoContent)
		}

		w = app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(-time.Minute), nil, u1))
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 0 {
			t.Errorf("got %+v, want no live session and no tombstone", got)
		}
	})

	t.Run("another user in the same or another org sees no tombstones", func(t *testing.T) {
		app := NewTestApp(t)
		u1, o1 := app.SeedUserWithOrg("u1@test.com", "sub1")
		u2, _ := app.SeedUserWithOrg("u2@test.com", "sub2")
		ws := app.SeedWorkoutSession(context.Background(), u1, o1, store.WorkoutSessionParams{})
		del(app, u1, ws.ID)

		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(-time.Minute), nil, u2))
		var got []entry
		DecodeJSON(t, w, &got)
		if len(got) != 0 {
			t.Errorf("u2 got %+v, want none", got)
		}
	})

	t.Run("include_deleted without updated_since returns 400", func(t *testing.T) {
		app := NewTestApp(t)
		u1, _ := app.SeedUserWithOrg("u1@test.com", "sub1")
		w := app.Do(app.AuthRequest(http.MethodGet, "/api/sessions?include_deleted=true", nil, u1))
		if w.Code != http.StatusBadRequest {
			t.Errorf("got status %d, want %d", w.Code, http.StatusBadRequest)
		}
	})

	t.Run("unauthorized", func(t *testing.T) {
		app := NewTestApp(t)
		r := httptest.NewRequest(http.MethodGet, "/api/sessions?include_deleted=true&updated_since="+since(-time.Minute), nil)
		if w := app.Do(r); w.Code != http.StatusUnauthorized {
			t.Errorf("got status %d, want %d", w.Code, http.StatusUnauthorized)
		}
	})
}
