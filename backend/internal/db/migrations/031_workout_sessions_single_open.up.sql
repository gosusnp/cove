-- Copyright (c) 2026 Jimmy Ma
-- SPDX-License-Identifier: Elastic-2.0

CREATE UNIQUE INDEX workout_sessions_one_open_per_user
    ON cove.workout_sessions (user_id)
    WHERE completed_at IS NULL;
