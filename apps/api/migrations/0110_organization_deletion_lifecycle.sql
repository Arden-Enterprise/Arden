-- Organization deletion, slice 1 (ADR 0044, docs/features/organization-deletion/SPEC.md).
-- Forward-only, no new table.
--
-- 1. arden.organization gains the PENDING_DELETION and PURGING states and one bounded deletion
--    journal (operation id, request time, the fixed 30 x 24-hour deadline, the state to restore,
--    the requesting Root, a bounded reason and a versioned progress object). A CHECK keeps the
--    fields all-set while deletion is pending/purging and all-clear otherwise. The requester is
--    the installation Root id without a cross-schema foreign key, so arden and arden_system keep
--    their separate restore boundaries.
-- 2. A BEFORE INSERT/UPDATE guard makes the journal immutable, refuses cancellation at or after
--    the deadline, refuses PURGING before the deadline and freezes every other organization column
--    while deletion is pending or purging.
-- 3. Access closes for locked organizations in one place: a RESTRICTIVE policy hides their
--    memberships from arden_runtime, so every actor/membership-derived read and write fails.
--    Private items and the notification outbox get the same restrictive gate, which also pauses
--    private-trash retention and notice delivery without losing their original timestamps.
--    share_organization_lifecycle_lock lets Core requests hold FOR KEY SHARE on the organization
--    so a request that started before scheduling either commits first or is refused.
-- 4. The index worker skips locked organizations; activation refuses them (AR002) under FOR SHARE,
--    and the worker's ORGANIZATION_UNAVAILABLE failure returns the job to the queue without
--    consuming an attempt, so a cancelled deletion resumes publication.
-- 5. Root-only arden_system routines preview the aggregate impact, read the lifecycle state,
--    schedule deletion (exact name, bounded reason, expected revision, idempotency key hash) and
--    cancel it before the deadline. Scheduling revokes pending invitations; cancellation does not
--    restore them. Both write an allowlisted administration_event without the reason or password.
--
-- Apply as the trusted superuser. New arden routines stay postgres-owned (repair inventory) and
-- arden_system routines stay superuser-owned (REVIEWED_SYSTEM_DEFINERS).

-- 1. Lifecycle journal.
ALTER TABLE arden.organization
    ADD COLUMN deletion_operation_id uuid,
    ADD COLUMN deletion_requested_at timestamptz,
    ADD COLUMN delete_after timestamptz,
    ADD COLUMN deletion_previous_status text,
    ADD COLUMN deletion_requested_by_id uuid,
    ADD COLUMN deletion_reason text,
    ADD COLUMN deletion_progress jsonb;

ALTER TABLE arden.organization
    DROP CONSTRAINT ck_organization_status,
    ADD CONSTRAINT ck_organization_status
        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED', 'PENDING_DELETION', 'PURGING')),
    ADD CONSTRAINT uq_organization_deletion_operation UNIQUE (deletion_operation_id),
    ADD CONSTRAINT ck_organization_deletion_journal CHECK (
        (status IN ('PENDING_DELETION', 'PURGING')
         AND deletion_operation_id IS NOT NULL
         AND deletion_requested_at IS NOT NULL
         AND delete_after IS NOT NULL
         AND delete_after = deletion_requested_at + interval '720 hours'
         AND deletion_previous_status IS NOT NULL
         AND deletion_previous_status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')
         AND deletion_requested_by_id IS NOT NULL
         AND deletion_reason IS NOT NULL
         AND deletion_reason = btrim(deletion_reason)
         AND char_length(deletion_reason) BETWEEN 1 AND 500
         AND deletion_progress IS NOT NULL
         AND jsonb_typeof(deletion_progress) = 'object'
         AND octet_length(deletion_progress::text) <= 8192)
        OR
        (status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')
         AND deletion_operation_id IS NULL AND deletion_requested_at IS NULL AND delete_after IS NULL
         AND deletion_previous_status IS NULL AND deletion_requested_by_id IS NULL
         AND deletion_reason IS NULL AND deletion_progress IS NULL));

-- 2. Transition guard (invoker trigger; it reads only OLD/NEW).
CREATE FUNCTION arden.guard_organization_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = arden, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status IN ('PENDING_DELETION', 'PURGING') THEN
            RAISE EXCEPTION 'A new organization cannot start in deletion' USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.status IN ('PENDING_DELETION', 'PURGING') THEN
        IF (NEW.name, NEW.slug, NEW.created_at, NEW.created_by_account_id, NEW.direct_share_enabled,
            NEW.direct_share_recipient_limit, NEW.direct_share_updated_by_id, NEW.direct_share_updated_at)
           IS DISTINCT FROM
           (OLD.name, OLD.slug, OLD.created_at, OLD.created_by_account_id, OLD.direct_share_enabled,
            OLD.direct_share_recipient_limit, OLD.direct_share_updated_by_id, OLD.direct_share_updated_at) THEN
            RAISE EXCEPTION 'An organization in deletion cannot change' USING ERRCODE = '55000';
        END IF;
        IF NEW.status IN ('PENDING_DELETION', 'PURGING') THEN
            IF (NEW.deletion_operation_id, NEW.deletion_requested_at, NEW.delete_after,
                NEW.deletion_previous_status, NEW.deletion_requested_by_id, NEW.deletion_reason)
               IS DISTINCT FROM
               (OLD.deletion_operation_id, OLD.deletion_requested_at, OLD.delete_after,
                OLD.deletion_previous_status, OLD.deletion_requested_by_id, OLD.deletion_reason) THEN
                RAISE EXCEPTION 'The deletion journal is immutable' USING ERRCODE = '55000';
            END IF;
            IF OLD.status = 'PURGING' AND NEW.status <> 'PURGING' THEN
                RAISE EXCEPTION 'A purge cannot return to the recovery window' USING ERRCODE = '55000';
            END IF;
            IF OLD.status = 'PENDING_DELETION' AND NEW.status = 'PURGING' AND now() < OLD.delete_after THEN
                RAISE EXCEPTION 'The recovery window has not ended' USING ERRCODE = '55000';
            END IF;
        ELSE
            IF OLD.status = 'PURGING' THEN
                RAISE EXCEPTION 'A purge cannot be cancelled' USING ERRCODE = 'AD412';
            END IF;
            -- clock_timestamp(), not now(): a cancellation whose lock wait crossed the deadline is refused.
            IF clock_timestamp() >= OLD.delete_after THEN
                RAISE EXCEPTION 'The recovery window has ended' USING ERRCODE = 'AD412';
            END IF;
            IF NEW.status <> OLD.deletion_previous_status THEN
                RAISE EXCEPTION 'Cancellation restores the saved state only' USING ERRCODE = '55000';
            END IF;
        END IF;
    ELSIF NEW.status IN ('PENDING_DELETION', 'PURGING') THEN
        IF NEW.status = 'PURGING' THEN
            RAISE EXCEPTION 'Deletion starts with the recovery window' USING ERRCODE = '55000';
        END IF;
        IF NEW.deletion_previous_status IS DISTINCT FROM OLD.status OR NEW.deletion_requested_at <> now() THEN
            RAISE EXCEPTION 'Deletion must record the current state and time' USING ERRCODE = '55000';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION arden.guard_organization_lifecycle() FROM PUBLIC;
CREATE TRIGGER trg_organization_lifecycle_guard
BEFORE INSERT OR UPDATE ON arden.organization
FOR EACH ROW EXECUTE FUNCTION arden.guard_organization_lifecycle();

-- 3. One access gate.
CREATE FUNCTION arden.organization_is_locked(p_organization_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = arden, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM arden.organization o
                    WHERE o.id = p_organization_id AND o.status IN ('PENDING_DELETION', 'PURGING'));
$$;
REVOKE ALL ON FUNCTION arden.organization_is_locked(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.organization_is_locked(uuid) TO arden_runtime, arden_notification_worker;

CREATE FUNCTION arden.private_workspace_is_locked(p_workspace_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = arden, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM arden.private_workspace w
                     JOIN arden.membership m ON m.id = w.membership_id
                     JOIN arden.organization o ON o.id = m.organization_id
                    WHERE w.id = p_workspace_id AND o.status IN ('PENDING_DELETION', 'PURGING'));
$$;
REVOKE ALL ON FUNCTION arden.private_workspace_is_locked(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.private_workspace_is_locked(uuid) TO arden_runtime;

-- Holds FOR KEY SHARE on the organization row for the caller's transaction and reports whether it
-- is locked for deletion. Scheduling takes FOR UPDATE, so it waits for requests already holding
-- this lock, and requests that start later see the new state. Unknown ids report false; the
-- caller's ordinary authorization then decides.
CREATE FUNCTION arden.share_organization_lifecycle_lock(p_organization_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = arden, pg_temp AS $$
DECLARE v_status text;
BEGIN
    SELECT o.status INTO v_status FROM arden.organization o WHERE o.id = p_organization_id FOR KEY SHARE;
    RETURN COALESCE(v_status IN ('PENDING_DELETION', 'PURGING'), false);
END;
$$;
REVOKE ALL ON FUNCTION arden.share_organization_lifecycle_lock(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.share_organization_lifecycle_lock(uuid) TO arden_runtime;

CREATE POLICY membership_organization_open ON arden.membership AS RESTRICTIVE FOR ALL TO arden_runtime
    USING (NOT arden.organization_is_locked(organization_id))
    WITH CHECK (NOT arden.organization_is_locked(organization_id));
CREATE POLICY private_document_organization_open ON arden.private_document AS RESTRICTIVE FOR ALL TO arden_runtime
    USING (NOT arden.private_workspace_is_locked(workspace_id))
    WITH CHECK (NOT arden.private_workspace_is_locked(workspace_id));
CREATE POLICY notification_outbox_organization_open ON arden.notification_outbox AS RESTRICTIVE FOR ALL
    TO arden_notification_worker
    USING (NOT arden.organization_is_locked(organization_id))
    WITH CHECK (NOT arden.organization_is_locked(organization_id));

-- 4. Index worker fence.
CREATE OR REPLACE FUNCTION arden.claim_knowledge_index_job(p_worker_id uuid, p_lease_seconds integer DEFAULT 90)
 RETURNS TABLE(job_id uuid, generation_id uuid, organization_id uuid, submission_id uuid, snapshot_version_id uuid, snapshot_content_hash text, source_uri text, mime_type text, attempt_count integer, max_attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF p_worker_id IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 600 THEN
        RAISE EXCEPTION 'Invalid indexing worker lease request' USING ERRCODE = '22023';
    END IF;

    WITH exhausted AS (
        UPDATE index_generation g
           SET status = 'FAILED', failure_code = 'INDEXING_LEASE_EXHAUSTED', completed_at = now(),
               job_status = 'FAILED', lease_owner_id = NULL, lease_expires_at = NULL,
               last_error_code = 'INDEXING_LEASE_EXHAUSTED', job_completed_at = now(), job_updated_at = now()
         WHERE g.job_status = 'RUNNING' AND g.lease_expires_at <= now()
           AND g.attempt_count >= g.max_attempts
        RETURNING g.review_submission_id AS submission_id
    )
    UPDATE review_submission s SET publication_state = 'FAILED'
      FROM exhausted e
     WHERE s.id = e.submission_id
       AND s.status = 'APPROVED' AND s.publication_state = 'PREPARING';

    RETURN QUERY
    WITH candidate AS (
        SELECT g.id AS generation_id
          FROM index_generation g
          JOIN review_submission s ON s.id = g.review_submission_id
         WHERE ((g.job_status = 'PENDING' AND g.available_at <= now())
            OR (g.job_status = 'RUNNING' AND g.lease_expires_at <= now()))
           AND g.attempt_count < g.max_attempts
           AND g.status IN ('PENDING', 'PROCESSING')
           AND s.status = 'APPROVED' AND s.publication_state = 'PREPARING'
           AND s.working_version_id = g.snapshot_version_id AND s.content_hash = g.snapshot_content_hash
           AND NOT arden.organization_is_locked(g.organization_id)
         ORDER BY g.available_at, g.job_created_at, g.job_id
         FOR UPDATE OF g, s SKIP LOCKED
         LIMIT 1
    ), claimed AS (
        UPDATE index_generation g
           SET status = 'PROCESSING', started_at = COALESCE(g.started_at, now()),
               job_status = 'RUNNING', attempt_count = g.attempt_count + 1, lease_owner_id = p_worker_id,
               lease_expires_at = now() + make_interval(secs => p_lease_seconds), last_error_code = NULL,
               job_updated_at = now()
          FROM candidate c
         WHERE g.id = c.generation_id
        RETURNING g.id AS generation_id,
           g.organization_id,
           g.review_submission_id AS submission_id,
           g.document_id AS shared_draft_id,
           g.snapshot_version_id,
           g.snapshot_content_hash,
           g.status,
           g.manifest AS manifest_json,
           g.failure_code,
           g.created_at,
           g.started_at,
           g.completed_at,
           g.updated_at,
           g.job_id,
           g.job_status,
           g.attempt_count,
           g.max_attempts,
           g.available_at,
           g.lease_owner_id,
           g.lease_expires_at,
           g.last_error_code,
           g.job_created_at,
           g.job_completed_at,
           g.job_updated_at
    )
    SELECT g.job_id, g.generation_id, g.organization_id, g.submission_id,
           g.snapshot_version_id, g.snapshot_content_hash, s.file_uri AS content_uri, s.mime_type,
           g.attempt_count, g.max_attempts
      FROM claimed g JOIN review_submission s ON s.id = g.submission_id;
END;
$function$;

CREATE OR REPLACE FUNCTION arden.complete_knowledge_index_job(p_job_id uuid, p_worker_id uuid, p_manifest jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    v_organization_id uuid;
    draft_id uuid;
    candidate_version integer;
    newest_published_version integer;
    result_id uuid;
BEGIN
    -- Organization deletion (0110): activation shares the organization row lock that scheduling
    -- takes FOR UPDATE, and a locked organization never gets a new current publication.
    SELECT g.organization_id INTO STRICT v_organization_id FROM index_generation g WHERE g.job_id = p_job_id;
    PERFORM 1 FROM organization o
     WHERE o.id = v_organization_id AND o.status NOT IN ('PENDING_DELETION', 'PURGING') FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization is unavailable for activation' USING ERRCODE = 'AR002';
    END IF;
    SELECT g.document_id AS shared_draft_id INTO STRICT draft_id
      FROM index_generation g
     WHERE g.job_id = p_job_id;
    -- Every activation for this draft holds the same lock before inspecting
    -- history or moving the current pointer. The next statement sees the
    -- preceding activation's committed state under READ COMMITTED.
    PERFORM 1 FROM company_document WHERE id = draft_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Index draft is unavailable' USING ERRCODE = '23514'; END IF;

    SELECT s.snapshot_version_no INTO STRICT candidate_version
      FROM index_generation g
      JOIN review_submission s ON s.id = g.review_submission_id
     WHERE g.job_id = p_job_id;
    -- Publication history remains a high-water mark even after unpublication;
    -- deleting a pointer must not enable an older delayed job to resurrect it.
    SELECT max(s.snapshot_version_no) INTO newest_published_version
      FROM published_version pv JOIN review_submission s ON pv.review_submission_id = s.id
     WHERE pv.document_id = draft_id;
    IF newest_published_version >= candidate_version THEN
        RAISE EXCEPTION 'Index generation is superseded by a published snapshot' USING ERRCODE = 'AR001';
    END IF;

    result_id := complete_knowledge_index_job_unordered_v1(p_job_id, p_worker_id, p_manifest);
    UPDATE review_submission SET publication_state = 'SUPERSEDED'
     WHERE document_id = draft_id AND publication_state = 'ACTIVE'
       AND id <> (SELECT review_submission_id AS submission_id FROM published_version WHERE id = result_id);
    RETURN result_id;
END;
$function$;

-- A job whose activation was refused because its organization became locked goes back to the queue without
-- consuming an attempt; claim skips it until cancellation reopens the organization. Only the Core worker's
-- activation refusal (AR002) reports ORGANIZATION_UNAVAILABLE (AI service failures use AI_* codes), so the
-- refund follows the code: a cancellation between the refused activation and this call still keeps the attempt.
CREATE OR REPLACE FUNCTION arden.fail_knowledge_index_job(p_job_id uuid, p_worker_id uuid, p_error_code text, p_retryable boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE generation_row index_generation%ROWTYPE;
BEGIN
    IF p_error_code IS NULL OR p_error_code !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN
        RAISE EXCEPTION 'Invalid indexing failure code' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO STRICT generation_row FROM index_generation g WHERE g.job_id = p_job_id FOR UPDATE;
    IF generation_row.job_status <> 'RUNNING' OR generation_row.lease_owner_id IS DISTINCT FROM p_worker_id THEN
        RAISE EXCEPTION 'Index job lease is no longer valid' USING ERRCODE = '40001';
    END IF;

    IF p_error_code = 'ORGANIZATION_UNAVAILABLE' THEN
        UPDATE index_generation
           SET status = 'PENDING', started_at = NULL,
               job_status = 'PENDING', lease_owner_id = NULL, lease_expires_at = NULL, last_error_code = p_error_code,
               attempt_count = GREATEST(generation_row.attempt_count - 1, 0),
               available_at = CASE WHEN arden.organization_is_locked(generation_row.organization_id)
                                   THEN now() + interval '15 minutes' ELSE now() END,
               job_updated_at = now()
         WHERE id = generation_row.id;
        RETURN 'PENDING';
    END IF;

    IF NOT p_retryable OR generation_row.attempt_count >= generation_row.max_attempts THEN
        UPDATE index_generation
           SET status = 'FAILED', failure_code = p_error_code, completed_at = now(),
               job_status = 'FAILED', lease_owner_id = NULL, lease_expires_at = NULL,
               last_error_code = p_error_code, job_completed_at = now(), job_updated_at = now()
         WHERE id = generation_row.id;
        UPDATE review_submission SET publication_state = CASE
            WHEN p_error_code = 'INDEX_GENERATION_SUPERSEDED' THEN 'SUPERSEDED' ELSE 'FAILED' END
         WHERE id = generation_row.review_submission_id AND status = 'APPROVED' AND publication_state = 'PREPARING';
        RETURN 'FAILED';
    END IF;

    UPDATE index_generation
       SET status = 'PENDING', started_at = NULL,
           job_status = 'PENDING', lease_owner_id = NULL, lease_expires_at = NULL, last_error_code = p_error_code,
           available_at = now() + make_interval(secs => LEAST(900, 30 * (2 ^ (generation_row.attempt_count - 1)))),
           job_updated_at = now()
     WHERE id = generation_row.id;
    RETURN 'PENDING';
END;
$function$;

-- 5. Root lifecycle routines.
CREATE FUNCTION arden_system.require_active_root(p_admin_id uuid)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM arden_system.administrator a WHERE a.id = p_admin_id AND a.status = 'ACTIVE') THEN
        RAISE EXCEPTION 'Root access needs an active administrator' USING ERRCODE = '42501';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.require_active_root(uuid) FROM PUBLIC;

-- The lifecycle revision a confirmation is bound to: any organization update changes it.
CREATE FUNCTION arden_system.organization_lifecycle_revision(p_updated_at timestamptz)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
    SELECT to_char(p_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
$$;
REVOKE ALL ON FUNCTION arden_system.organization_lifecycle_revision(timestamptz) FROM PUBLIC;

CREATE FUNCTION arden_system.preview_organization_deletion(p_admin_id uuid, p_organization_id uuid)
RETURNS TABLE (organization_id uuid, name text, status text, revision text,
               member_count integer, department_count integer, document_count integer,
               published_version_count integer, private_item_count integer, uploaded_pdf_count integer,
               pending_review_count integer, active_index_job_count integer, conversation_count integer,
               pending_invitation_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    PERFORM arden_system.require_active_root(p_admin_id);
    IF NOT EXISTS (SELECT 1 FROM arden.organization o WHERE o.id = p_organization_id) THEN
        RAISE EXCEPTION 'Organization is not available' USING ERRCODE = '42704';
    END IF;
    -- Aggregate counts only: no titles, file names or per-owner inventory.
    RETURN QUERY
    SELECT o.id, o.name, o.status, arden_system.organization_lifecycle_revision(o.updated_at),
           (SELECT count(*)::integer FROM arden.membership m
             WHERE m.organization_id = o.id AND m.status = 'ACTIVE'
               AND NOT arden.iam_membership_has_permission(m.id, o.id, 'ROOT')),
           (SELECT count(*)::integer FROM arden.department d WHERE d.organization_id = o.id AND d.status = 'ACTIVE'),
           (SELECT count(*)::integer FROM arden.company_document c WHERE c.organization_id = o.id),
           (SELECT count(*)::integer FROM arden.published_version pv
              JOIN arden.company_document c ON c.id = pv.document_id WHERE c.organization_id = o.id),
           (SELECT count(*)::integer FROM arden.private_document pd
              JOIN arden.private_workspace w ON w.id = pd.workspace_id
              JOIN arden.membership m ON m.id = w.membership_id
             WHERE m.organization_id = o.id AND pd.status <> 'PURGED'),
           (SELECT count(*)::integer FROM arden.uploaded_pdf u WHERE u.organization_id = o.id AND u.removed_at IS NULL),
           (SELECT count(*)::integer FROM arden.review_submission s
             WHERE s.organization_id = o.id AND s.status = 'PENDING_REVIEW'),
           (SELECT count(*)::integer FROM arden.index_generation g
             WHERE g.organization_id = o.id AND g.status IN ('PENDING', 'PROCESSING')),
           (SELECT count(*)::integer FROM arden.conversation cv WHERE cv.organization_id = o.id),
           (SELECT count(*)::integer FROM arden.invitation i
             WHERE i.organization_id = o.id AND i.status = 'PENDING' AND i.expires_at > now())
      FROM arden.organization o
     WHERE o.id = p_organization_id;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.preview_organization_deletion(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.preview_organization_deletion(uuid, uuid) TO arden_system_auth;

CREATE FUNCTION arden_system.organization_deletion_state(p_admin_id uuid, p_organization_id uuid)
RETURNS TABLE (organization_id uuid, name text, status text, revision text, operation_id uuid,
               requested_at timestamptz, delete_after timestamptz, previous_status text, stage text,
               can_cancel boolean, checked_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    PERFORM arden_system.require_active_root(p_admin_id);
    IF NOT EXISTS (SELECT 1 FROM arden.organization o WHERE o.id = p_organization_id) THEN
        RAISE EXCEPTION 'Organization is not available' USING ERRCODE = '42704';
    END IF;
    RETURN QUERY
    SELECT o.id, o.name, o.status, arden_system.organization_lifecycle_revision(o.updated_at),
           o.deletion_operation_id, o.deletion_requested_at, o.delete_after, o.deletion_previous_status,
           o.deletion_progress ->> 'stage',
           o.status = 'PENDING_DELETION' AND now() < o.delete_after,
           now()
      FROM arden.organization o
     WHERE o.id = p_organization_id;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.organization_deletion_state(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.organization_deletion_state(uuid, uuid) TO arden_system_auth;

CREATE FUNCTION arden_system.schedule_organization_deletion(p_admin_id uuid, p_organization_id uuid,
    p_confirmation_name text, p_reason text, p_expected_revision text, p_idempotency_key text, p_request_id text)
RETURNS TABLE (operation_id uuid, organization_status text, requested_at timestamptz, delete_after timestamptz,
               replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    v_org arden.organization%ROWTYPE;
    v_key_hash text;
    v_prior arden_system.administration_event%ROWTYPE;
    v_operation uuid;
    v_reason text := btrim(COALESCE(p_reason, ''));
    v_revoked integer;
BEGIN
    PERFORM arden_system.require_active_root(p_admin_id);
    IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' THEN
        RAISE EXCEPTION 'Invalid idempotency key' USING ERRCODE = '22023';
    END IF;
    v_key_hash := encode(sha256(convert_to(p_idempotency_key, 'UTF8')), 'hex');
    PERFORM pg_advisory_xact_lock(hashtextextended('arden:organization-deletion-key:' || v_key_hash, 0));

    -- A replayed request returns its original operation, even after cancellation, and never
    -- creates a second one.
    SELECT * INTO v_prior FROM arden_system.administration_event e
     WHERE e.event_type = 'ORGANIZATION_DELETION_SCHEDULED' AND e.details ->> 'idempotencyKeyHash' = v_key_hash
     LIMIT 1;
    IF FOUND THEN
        IF v_prior.actor_id IS DISTINCT FROM p_admin_id
           OR v_prior.details ->> 'organizationId' <> p_organization_id::text THEN
            RAISE EXCEPTION 'Idempotency key was used for another request' USING ERRCODE = 'AD411';
        END IF;
        RETURN QUERY
        SELECT (v_prior.details ->> 'operationId')::uuid,
               COALESCE((SELECT o.status FROM arden.organization o
                          WHERE o.id = p_organization_id
                            AND o.deletion_operation_id = (v_prior.details ->> 'operationId')::uuid),
                        CASE WHEN EXISTS (SELECT 1 FROM arden_system.administration_event c
                                           WHERE c.event_type = 'ORGANIZATION_DELETION_CANCELLED'
                                             AND c.details ->> 'operationId' = v_prior.details ->> 'operationId')
                             THEN 'CANCELLED' ELSE 'DELETED' END),
               (v_prior.details ->> 'requestedAt')::timestamptz,
               (v_prior.details ->> 'deleteAfter')::timestamptz,
               true;
        RETURN;
    END IF;

    SELECT * INTO v_org FROM arden.organization o WHERE o.id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization is not available' USING ERRCODE = '42704';
    END IF;
    IF v_org.status NOT IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED') THEN
        RAISE EXCEPTION 'Organization deletion is already in progress' USING ERRCODE = 'AD410';
    END IF;
    IF p_expected_revision IS DISTINCT FROM arden_system.organization_lifecycle_revision(v_org.updated_at) THEN
        RAISE EXCEPTION 'Organization changed since the preview' USING ERRCODE = 'AD409';
    END IF;
    IF p_confirmation_name IS NULL OR btrim(p_confirmation_name) <> v_org.name THEN
        RAISE EXCEPTION 'Confirmation name does not match' USING ERRCODE = '22023';
    END IF;
    IF char_length(v_reason) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'Enter a reason of up to 500 characters' USING ERRCODE = '22023';
    END IF;

    v_operation := gen_random_uuid();
    UPDATE arden.organization o
       SET status = 'PENDING_DELETION', deletion_operation_id = v_operation, deletion_requested_at = now(),
           delete_after = now() + interval '720 hours', deletion_previous_status = v_org.status,
           deletion_requested_by_id = p_admin_id, deletion_reason = v_reason,
           deletion_progress = jsonb_build_object('version', 1, 'stage', 'WAITING')
     WHERE o.id = p_organization_id;
    WITH revoked AS (
        UPDATE arden.invitation i SET status = 'REVOKED', revoked_at = now()
         WHERE i.organization_id = p_organization_id AND i.status = 'PENDING'
        RETURNING 1)
    SELECT count(*)::integer INTO v_revoked FROM revoked;
    INSERT INTO arden_system.administration_event (actor_id, event_type, target_id, request_id, details)
    VALUES (p_admin_id, 'ORGANIZATION_DELETION_SCHEDULED', NULL, p_request_id, jsonb_build_object(
        'operationId', v_operation, 'organizationId', p_organization_id, 'previousStatus', v_org.status,
        'requestedAt', now(), 'deleteAfter', now() + interval '720 hours',
        'idempotencyKeyHash', v_key_hash, 'revokedInvitationCount', v_revoked));
    RETURN QUERY SELECT v_operation, 'PENDING_DELETION'::text, now(), now() + interval '720 hours', false;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.schedule_organization_deletion(uuid, uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.schedule_organization_deletion(uuid, uuid, text, text, text, text, text)
    TO arden_system_auth;

CREATE FUNCTION arden_system.cancel_organization_deletion(p_admin_id uuid, p_organization_id uuid,
    p_operation_id uuid, p_request_id text)
RETURNS TABLE (organization_status text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE v_org arden.organization%ROWTYPE;
BEGIN
    PERFORM arden_system.require_active_root(p_admin_id);
    SELECT * INTO v_org FROM arden.organization o WHERE o.id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization is not available' USING ERRCODE = '42704';
    END IF;
    IF v_org.deletion_operation_id = p_operation_id THEN
        IF v_org.status = 'PURGING' OR clock_timestamp() >= v_org.delete_after THEN
            RAISE EXCEPTION 'The recovery window has ended' USING ERRCODE = 'AD412';
        END IF;
        UPDATE arden.organization o
           SET status = v_org.deletion_previous_status, deletion_operation_id = NULL, deletion_requested_at = NULL,
               delete_after = NULL, deletion_previous_status = NULL, deletion_requested_by_id = NULL,
               deletion_reason = NULL, deletion_progress = NULL
         WHERE o.id = p_organization_id;
        INSERT INTO arden_system.administration_event (actor_id, event_type, target_id, request_id, details)
        VALUES (p_admin_id, 'ORGANIZATION_DELETION_CANCELLED', NULL, p_request_id, jsonb_build_object(
            'operationId', p_operation_id, 'organizationId', p_organization_id,
            'restoredStatus', v_org.deletion_previous_status));
        RETURN QUERY SELECT v_org.deletion_previous_status, false;
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM arden_system.administration_event e
                WHERE e.event_type = 'ORGANIZATION_DELETION_CANCELLED'
                  AND e.details ->> 'operationId' = p_operation_id::text
                  AND e.details ->> 'organizationId' = p_organization_id::text) THEN
        RETURN QUERY SELECT v_org.status, true;
        RETURN;
    END IF;
    RAISE EXCEPTION 'No pending deletion matches this operation' USING ERRCODE = 'AD410';
END;
$$;
REVOKE ALL ON FUNCTION arden_system.cancel_organization_deletion(uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.cancel_organization_deletion(uuid, uuid, uuid, text) TO arden_system_auth;
