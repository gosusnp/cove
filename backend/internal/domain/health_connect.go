// Copyright (c) 2026 Jimmy Ma
// SPDX-License-Identifier: Elastic-2.0

package domain

import "strings"

// Health Connect ExerciseSessionRecord.EXERCISE_TYPE_* values used by Cove.
// Values mirror androidx.health.connect:connect-client 1.1.0.
const (
	hcExerciseOtherWorkout      = 0
	hcExerciseBadminton         = 2
	hcExerciseBaseball          = 4
	hcExerciseBasketball        = 5
	hcExerciseBiking            = 8
	hcExerciseBikingStationary  = 9
	hcExerciseBootCamp          = 10
	hcExerciseBoxing            = 11
	hcExerciseCalisthenics      = 13
	hcExerciseDancing           = 16
	hcExerciseElliptical        = 25
	hcExerciseFencing           = 27
	hcExerciseFootballAmerican  = 28
	hcExerciseGolf              = 32
	hcExerciseGymnastics        = 34
	hcExerciseHandball          = 35
	hcExerciseHIIT              = 36
	hcExerciseHiking            = 37
	hcExerciseIceHockey         = 38
	hcExerciseIceSkating        = 39
	hcExerciseMartialArts       = 44
	hcExercisePilates           = 48
	hcExerciseRockClimbing      = 51
	hcExerciseRowing            = 53
	hcExerciseRowingMachine     = 54
	hcExerciseRugby             = 55
	hcExerciseRunning           = 56
	hcExerciseRunningTreadmill  = 57
	hcExerciseSkating           = 60
	hcExerciseSkiing            = 61
	hcExerciseSnowboarding      = 62
	hcExerciseSoccer            = 64
	hcExerciseSquash            = 66
	hcExerciseStrengthTraining  = 70
	hcExerciseStretching        = 71
	hcExerciseSurfing           = 72
	hcExerciseSwimmingOpenWater = 73
	hcExerciseSwimmingPool      = 74
	hcExerciseTableTennis       = 75
	hcExerciseTennis            = 76
	hcExerciseVolleyball        = 78
	hcExerciseWalking           = 79
	hcExerciseWaterPolo         = 80
	hcExerciseWeightlifting     = 81
	hcExerciseYoga              = 83
)

// hcExerciseTypes maps lowercased KnownActivities (and common aliases) to
// Health Connect exercise types. Unlisted activities map to OTHER_WORKOUT.
var hcExerciseTypes = map[string]int{
	"badminton":        hcExerciseBadminton,
	"baseball":         hcExerciseBaseball,
	"basketball":       hcExerciseBasketball,
	"bicycling":        hcExerciseBiking,
	"bmx":              hcExerciseBiking,
	"bodyboard":        hcExerciseSurfing,
	"bouldering":       hcExerciseRockClimbing,
	"boxing":           hcExerciseBoxing,
	"calisthenics":     hcExerciseCalisthenics,
	"circuit training": hcExerciseBootCamp,
	"climbing":         hcExerciseRockClimbing,
	"crossfit":         hcExerciseHIIT,
	"dancing":          hcExerciseDancing,
	"elliptical":       hcExerciseElliptical,
	"fencing":          hcExerciseFencing,
	"football":         hcExerciseFootballAmerican,
	"golf":             hcExerciseGolf,
	"gymnastics":       hcExerciseGymnastics,
	"handball":         hcExerciseHandball,
	"hiit":             hcExerciseHIIT,
	"hiking":           hcExerciseHiking,
	"ice hockey":       hcExerciseIceHockey,
	"ice skating":      hcExerciseIceSkating,
	"indoor cycling":   hcExerciseBikingStationary,
	"indoor running":   hcExerciseRunningTreadmill,
	"martial arts":     hcExerciseMartialArts,
	"pilates":          hcExercisePilates,
	"rock climbing":    hcExerciseRockClimbing,
	"rowing":           hcExerciseRowing,
	"rugby":            hcExerciseRugby,
	"run":              hcExerciseRunning,
	"skating":          hcExerciseSkating,
	"skiing":           hcExerciseSkiing,
	"snowboarding":     hcExerciseSnowboarding,
	"soccer":           hcExerciseSoccer,
	"sports climbing":  hcExerciseRockClimbing,
	"squash":           hcExerciseSquash,
	"stretching":       hcExerciseStretching,
	"surfing":          hcExerciseSurfing,
	"swimming":         hcExerciseSwimmingPool,
	"table tennis":     hcExerciseTableTennis,
	"tennis":           hcExerciseTennis,
	"volleyball":       hcExerciseVolleyball,
	"walk":             hcExerciseWalking,
	"water polo":       hcExerciseWaterPolo,
	"weightlifting":    hcExerciseWeightlifting,
	"yoga":             hcExerciseYoga,
	"zumba":            hcExerciseDancing,
}

// HealthConnectExerciseType returns the Health Connect EXERCISE_TYPE_* integer
// for a Cove activity name. Unknown or empty activities map to OTHER_WORKOUT.
func HealthConnectExerciseType(activity *string) int {
	if activity == nil {
		return hcExerciseOtherWorkout
	}
	if t, ok := hcExerciseTypes[strings.ToLower(strings.TrimSpace(*activity))]; ok {
		return t
	}
	return hcExerciseOtherWorkout
}

// DefaultImportedActivity labels Health Connect sessions whose exercise type
// has no Cove equivalent.
const DefaultImportedActivity = "Workout"

// activityByHCType is the reverse of hcExerciseTypes. The forward map is
// many-to-one (e.g. climbing and bouldering both write as ROCK_CLIMBING), so
// each Health Connect type picks one canonical Cove activity here.
var activityByHCType = map[int]string{
	hcExerciseBadminton:         "Badminton",
	hcExerciseBaseball:          "Baseball",
	hcExerciseBasketball:        "Basketball",
	hcExerciseBiking:            "Bicycling",
	hcExerciseBikingStationary:  "Indoor Cycling",
	hcExerciseBootCamp:          "Circuit Training",
	hcExerciseBoxing:            "Boxing",
	hcExerciseCalisthenics:      "Calisthenics",
	hcExerciseDancing:           "Dancing",
	hcExerciseElliptical:        "Elliptical",
	hcExerciseFencing:           "Fencing",
	hcExerciseFootballAmerican:  "Football",
	hcExerciseGolf:              "Golf",
	hcExerciseGymnastics:        "Gymnastics",
	hcExerciseHandball:          "Handball",
	hcExerciseHIIT:              "HIIT",
	hcExerciseHiking:            "Hiking",
	hcExerciseIceHockey:         "Ice Hockey",
	hcExerciseIceSkating:        "Ice Skating",
	hcExerciseMartialArts:       "Martial Arts",
	hcExercisePilates:           "Pilates",
	hcExerciseRockClimbing:      "Climbing",
	hcExerciseRowing:            "Rowing",
	hcExerciseRowingMachine:     "Rowing",
	hcExerciseRugby:             "Rugby",
	hcExerciseRunning:           "Run",
	hcExerciseRunningTreadmill:  "Indoor Running",
	hcExerciseSkating:           "Skating",
	hcExerciseSkiing:            "Skiing",
	hcExerciseSnowboarding:      "Snowboarding",
	hcExerciseSoccer:            "Soccer",
	hcExerciseSquash:            "Squash",
	hcExerciseStrengthTraining:  "Weightlifting",
	hcExerciseStretching:        "Stretching",
	hcExerciseSurfing:           "Surfing",
	hcExerciseSwimmingOpenWater: "Swimming",
	hcExerciseSwimmingPool:      "Swimming",
	hcExerciseTableTennis:       "Table Tennis",
	hcExerciseTennis:            "Tennis",
	hcExerciseVolleyball:        "Volleyball",
	hcExerciseWalking:           "Walk",
	hcExerciseWaterPolo:         "Water Polo",
	hcExerciseWeightlifting:     "Weightlifting",
	hcExerciseYoga:              "Yoga",
}

// ActivityFromHealthConnectType returns the Cove activity for a Health Connect
// EXERCISE_TYPE_* integer, or DefaultImportedActivity when it has no mapping.
func ActivityFromHealthConnectType(t int) string {
	if a, ok := activityByHCType[t]; ok {
		return a
	}
	return DefaultImportedActivity
}
