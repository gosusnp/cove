// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

package domain

import (
	"strings"
	"testing"
)

func TestHealthConnectExerciseType(t *testing.T) {
	s := func(v string) *string { return &v }
	tests := []struct {
		name     string
		activity *string
		want     int
	}{
		{"nil", nil, 0},
		{"known", s("Weightlifting"), 81},
		{"case and whitespace", s("  yoga "), 83},
		{"alias", s("Indoor Cycling"), 9},
		{"unmapped known", s("Horse Riding"), 0},
		{"custom", s("Underwater basket weaving"), 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := HealthConnectExerciseType(tt.activity); got != tt.want {
				t.Errorf("got %d, want %d", got, tt.want)
			}
		})
	}
}

func TestHealthConnectMapKeysAreKnownActivities(t *testing.T) {
	known := map[string]bool{}
	for _, a := range KnownActivities {
		known[strings.ToLower(a)] = true
	}
	for k := range hcExerciseTypes {
		if !known[k] {
			t.Errorf("mapping key %q is not in KnownActivities", k)
		}
	}
}

func TestActivityFromHealthConnectType(t *testing.T) {
	tests := []struct {
		hcType int
		want   string
	}{
		{51, "Climbing"},
		{56, "Run"},
		{70, "Weightlifting"},
		{81, "Weightlifting"},
		{73, "Swimming"},
		{0, DefaultImportedActivity},
		{9999, DefaultImportedActivity},
	}
	for _, tt := range tests {
		if got := ActivityFromHealthConnectType(tt.hcType); got != tt.want {
			t.Errorf("ActivityFromHealthConnectType(%d) = %q, want %q", tt.hcType, got, tt.want)
		}
	}
}

// Every canonical activity must round-trip: writing it to Health Connect and
// reading it back should not turn it into a different activity.
func TestHealthConnectMappingRoundTrip(t *testing.T) {
	for hcType, activity := range activityByHCType {
		a := activity
		back := HealthConnectExerciseType(&a)
		if ActivityFromHealthConnectType(back) != activity {
			t.Errorf("hc type %d -> %q -> hc type %d -> %q, want %q",
				hcType, activity, back, ActivityFromHealthConnectType(back), activity)
		}
	}
}
