-- Copyright (c) 2026 Jimmy Ma
-- SPDX-License-Identifier: Elastic-2.0

-- Tombstones for hard-deleted workout sessions, so delta sync clients can learn
-- about deletes. Holds only an opaque id and timestamps, no session content.
-- session_id has no foreign key: the session row is gone by design.
CREATE TABLE cove.workout_session_deletions (
    session_id BIGINT      PRIMARY KEY,
    org_id     UUID        NOT NULL REFERENCES cove.orgs(id),
    user_id    UUID        NOT NULL REFERENCES cove.users(id),
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID        NOT NULL REFERENCES cove.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by UUID        REFERENCES cove.users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER workout_session_deletions_bookkeeping
BEFORE INSERT OR UPDATE ON cove.workout_session_deletions
FOR EACH ROW EXECUTE FUNCTION cove.update_bookkeeping_columns();

CREATE INDEX idx_workout_session_deletions_user
    ON cove.workout_session_deletions (org_id, user_id, deleted_at);

ALTER TABLE cove.workout_session_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cove.workout_session_deletions FORCE ROW LEVEL SECURITY;

CREATE POLICY workout_session_deletions_select ON cove.workout_session_deletions
FOR SELECT TO PUBLIC
USING (org_id = cove.current_app_org_id() OR cove.current_app_is_service());

CREATE POLICY workout_session_deletions_insert ON cove.workout_session_deletions
FOR INSERT TO PUBLIC
WITH CHECK (org_id = cove.current_app_org_id());
