// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

package mcp

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/gosusnp/cove/backend/internal/domain"
	"github.com/gosusnp/cove/backend/internal/service"
	"github.com/gosusnp/cove/backend/internal/store"
	"github.com/gosusnp/cove/backend/internal/testutil"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// newTestMCPClient wires real services to an in-memory MCP server and returns a
// connected client plus an identity-bearing context.
func newTestMCPClient(t *testing.T) (context.Context, *mcp.ClientSession) {
	t.Helper()
	database := testutil.NewDB(t)

	uSvc := service.NewUserService(database, store.NewUserStore(), store.NewOrgStore())
	user, _, err := uSvc.GetOrCreate(context.Background(), "test@example.com", "sub123")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	var orgID domain.OrgID
	if err := database.QueryRow(`SELECT org_id FROM cove.org_members WHERE user_id = $1`, user.ID).Scan(&orgID); err != nil {
		t.Fatalf("get org: %v", err)
	}
	ctx := domain.NewContext(context.Background(), &domain.Identity{UserID: user.ID, OrgID: orgID})

	exStore := store.NewExerciseStore()
	server := NewServer(Services{
		Exercises: service.NewExerciseService(database, exStore),
		Programs:  service.NewProgramService(database, exStore),
	})

	serverTransport, clientTransport := mcp.NewInMemoryTransports()
	ss, err := server.Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatalf("server connect: %v", err)
	}
	t.Cleanup(func() { _ = ss.Close() })

	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1.0.0"}, nil)
	cs, err := client.Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatalf("client connect: %v", err)
	}
	t.Cleanup(func() { _ = cs.Close() })
	return ctx, cs
}

func callToolText(ctx context.Context, t *testing.T, cs *mcp.ClientSession, name string, args map[string]any) string {
	t.Helper()
	res, err := cs.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatalf("call %s: %v", name, err)
	}
	var b strings.Builder
	for _, c := range res.Content {
		if tc, ok := c.(*mcp.TextContent); ok {
			b.WriteString(tc.Text)
		}
	}
	if res.IsError {
		t.Fatalf("tool %s returned error: %s", name, b.String())
	}
	return b.String()
}

// createdID extracts N from a tool reply starting with "**Name** (id N)".
func createdID(t *testing.T, reply string) int64 {
	t.Helper()
	var id int64
	if _, err := fmt.Sscanf(reply[strings.Index(reply, "(id "):], "(id %d)", &id); err != nil {
		t.Fatalf("parse id from %q: %v", reply, err)
	}
	return id
}

// TestGetProgramTool_RoundTripWeightsAndIDs creates a program with weights via
// create_program_full, reads it back via get_program, and checks that weights
// match and that the IDs needed by update_program_exercise are present.
func TestGetProgramTool_RoundTripWeightsAndIDs(t *testing.T) {
	ctx, cs := newTestMCPClient(t)

	squatID := createdID(t, callToolText(ctx, t, cs, "create_exercise", map[string]any{"name": "Squat", "is_public": false}))
	pullupID := createdID(t, callToolText(ctx, t, cs, "create_exercise", map[string]any{"name": "Pull-up", "is_public": false}))

	created := callToolText(ctx, t, cs, "create_program_full", map[string]any{
		"name": "Strength",
		"sets": []any{map[string]any{
			"rounds": 3,
			"exercises": []any{
				map[string]any{"exercise_id": squatID, "reps": 5, "weight": 135.0, "weight_unit": "lb"},
				map[string]any{"exercise_id": pullupID, "reps": 8, "weight": -10.0, "weight_unit": "kg"},
			},
		}},
	})

	programID := createdID(t, created)

	got := callToolText(ctx, t, cs, "get_program", map[string]any{"id": programID})
	for _, want := range []string{
		" · 3 rounds)",
		"- Squat (id ",
		"5 reps · +135lb",
		"- Pull-up (id ",
		"8 reps · -10kg (assisted)",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("expected %q in get_program output:\n%s", want, got)
		}
	}
}
