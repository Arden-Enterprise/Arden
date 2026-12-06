-- ADR 0044: bounded purge journal and separate worker execution role. Apply as the bootstrap
-- superuser. The worker has no direct table grants. Scheduling remains capability-gated in Core.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arden_organization_purge_worker') THEN
        CREATE ROLE arden_organization_purge_worker NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
    END IF;
END;
$$;
GRANT USAGE ON SCHEMA arden_system TO arden_organization_purge_worker;

-- Keep these integrity checks active. The finalization transaction is the only writer that
-- defers the four restrictive edges in the otherwise cyclic tenant deletion graph.
ALTER TABLE arden.company_document DROP CONSTRAINT fk_shared_draft_published_source,
    ADD CONSTRAINT fk_shared_draft_published_source FOREIGN KEY (source_published_version_id)
      REFERENCES arden.published_version(id) ON UPDATE RESTRICT DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE arden.review_submission DROP CONSTRAINT fk_shared_submission_target_publication,
    ADD CONSTRAINT fk_shared_submission_target_publication FOREIGN KEY (target_published_version_id)
      REFERENCES arden.published_version(id) ON UPDATE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
    DROP CONSTRAINT fk_submission_base_publication,
    ADD CONSTRAINT fk_submission_base_publication FOREIGN KEY (base_published_version_id, document_id)
      REFERENCES arden.published_version(id, document_id) ON UPDATE RESTRICT DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE arden.organization DROP CONSTRAINT fk_organization_direct_share_editor,
    ADD CONSTRAINT fk_organization_direct_share_editor FOREIGN KEY (direct_share_updated_by_id, id)
      REFERENCES arden.membership(id, organization_id) ON UPDATE RESTRICT DEFERRABLE INITIALLY IMMEDIATE;

CREATE INDEX organization_purge_due ON arden.organization (delete_after, id)
    WHERE status IN ('PENDING_DELETION', 'PURGING');
CREATE INDEX organization_deletion_receipt ON arden_system.administration_event
    ((details ->> 'operationId'), occurred_at)
    WHERE event_type = 'ORGANIZATION_DELETION_COMPLETED';

-- All live file reference columns, including the two variants of a private PDF. Older versions
-- of review_submission are scoped to the submitter when organization_id was not yet set.
CREATE VIEW arden.organization_purge_files WITH (security_invoker = true) AS
    SELECT m.organization_id, uri.file_uri
      FROM arden.private_version v
      JOIN arden.private_document d ON d.id = v.document_id
      JOIN arden.private_workspace w ON w.id = d.workspace_id
      JOIN arden.membership m ON m.id = w.membership_id
      CROSS JOIN LATERAL (VALUES (v.file_uri), (v.text_uri)) uri(file_uri)
     WHERE uri.file_uri IS NOT NULL
    UNION ALL
    SELECT d.organization_id, v.file_uri FROM arden.working_version v
      JOIN arden.company_document d ON d.id = v.document_id
    UNION ALL
    SELECT COALESCE(s.organization_id, m.organization_id), s.file_uri FROM arden.review_submission s
      JOIN arden.membership m ON m.id = s.submitted_by_id WHERE s.file_uri IS NOT NULL
    UNION ALL
    SELECT d.organization_id, p.file_uri FROM arden.published_version p
      JOIN arden.company_document d ON d.id = p.document_id;

CREATE FUNCTION arden_system.claim_organization_purge()
RETURNS TABLE (organization_id uuid, operation_id uuid, lease_id uuid, stage text,
               requested_at timestamptz, delete_after timestamptz, root_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
    WITH candidate AS (
        SELECT id FROM arden.organization
         WHERE status IN ('PENDING_DELETION', 'PURGING') AND delete_after <= now()
           AND COALESCE((deletion_progress ->> 'leaseUntil')::timestamptz, '-infinity') <= now()
           AND COALESCE((deletion_progress ->> 'retryAfter')::timestamptz, '-infinity') <= now()
           AND COALESCE((deletion_progress ->> 'failures')::int, 0) < 5
         ORDER BY delete_after, id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE arden.organization o SET status = 'PURGING',
        deletion_progress = o.deletion_progress || jsonb_build_object(
            'stage', CASE WHEN o.status = 'PENDING_DELETION' THEN 'FENCE' ELSE o.deletion_progress ->> 'stage' END,
            'leaseId', gen_random_uuid(), 'leaseUntil', now() + interval '5 minutes')
      FROM candidate WHERE o.id = candidate.id
    RETURNING o.id, o.deletion_operation_id, (o.deletion_progress ->> 'leaseId')::uuid, o.deletion_progress ->> 'stage',
              o.deletion_requested_at, o.delete_after, o.deletion_requested_by_id;
$$;

-- Internal helper. Read and lock the same row that serializes cancellation and claim.
CREATE FUNCTION arden_system.lock_organization_purge(p_org uuid, p_operation uuid, p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = arden_system, arden, pg_temp AS $$
DECLARE progress jsonb;
BEGIN
    SELECT deletion_progress INTO progress FROM arden.organization
     WHERE id = p_org AND status = 'PURGING' AND deletion_operation_id = p_operation FOR UPDATE;
    IF NOT FOUND OR (progress ->> 'leaseId')::uuid IS DISTINCT FROM p_lease OR p_lease IS NULL
        OR (progress ->> 'leaseUntil')::timestamptz <= clock_timestamp() THEN
        RAISE EXCEPTION 'Organization purge lease expired' USING ERRCODE = 'AD410';
    END IF;
    RETURN progress;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.lock_organization_purge(uuid, uuid, uuid) FROM PUBLIC;

CREATE FUNCTION arden_system.prepare_organization_purge_files(p_org uuid, p_operation uuid, p_lease uuid)
RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    progress jsonb := arden_system.lock_organization_purge(p_org, p_operation, p_lease);
    batch jsonb := progress -> 'batch';
BEGIN
    IF progress ->> 'stage' <> 'FILES' THEN
        RAISE EXCEPTION 'Organization purge stage changed' USING ERRCODE = 'AD410';
    END IF;
    IF batch IS NULL THEN
        SELECT COALESCE(jsonb_agg(f.file_uri ORDER BY f.file_uri COLLATE "C"), '[]'::jsonb) INTO batch
          FROM (SELECT DISTINCT file_uri COLLATE "C" AS file_uri FROM arden.organization_purge_files
                 WHERE organization_id = p_org AND file_uri COLLATE "C" > COALESCE(progress ->> 'cursor', '')
                 ORDER BY 1 LIMIT 32) f;
        UPDATE arden.organization SET deletion_progress = progress || jsonb_build_object('batch', batch) WHERE id = p_org;
    END IF;
    -- A surviving organization's reference always wins. Application writes allocate opaque object
    -- IDs or copy an existing reference within the same organization. They cannot adopt a target ID.
    RETURN ARRAY(SELECT u.file_uri FROM jsonb_array_elements_text(batch) AS u(file_uri)
                  WHERE NOT EXISTS (SELECT 1 FROM arden.organization_purge_files f
                                     WHERE f.organization_id <> p_org AND lower(f.file_uri) = lower(u.file_uri)));
END;
$$;

CREATE FUNCTION arden_system.advance_organization_purge(p_org uuid, p_operation uuid, p_lease uuid, p_error text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    progress jsonb := arden_system.lock_organization_purge(p_org, p_operation, p_lease) - 'leaseId' - 'leaseUntil';
    failures int;
BEGIN
    IF p_error IS NOT NULL THEN
        IF p_error NOT IN ('AI_CLEANUP', 'FILE_CLEANUP', 'DATABASE_CLEANUP', 'RESTORE_LEDGER') THEN
            RAISE EXCEPTION 'Unknown purge failure' USING ERRCODE = '22023';
        END IF;
        failures := COALESCE((progress ->> 'failures')::int, 0) + 1;
        progress := progress || jsonb_build_object('error', p_error, 'failures', failures,
            'retryAfter', now() + make_interval(mins => (1 << LEAST(failures - 1, 4))));
    ELSE
        progress := progress - 'error' - 'failures' - 'retryAfter';
        CASE progress ->> 'stage'
        WHEN 'FENCE' THEN
            progress := progress || '{"stage":"FILES"}'::jsonb;
        WHEN 'FILES' THEN
            IF NOT (progress ? 'batch') THEN
                RAISE EXCEPTION 'No prepared purge batch' USING ERRCODE = 'AD410';
            ELSIF progress -> 'batch' = '[]'::jsonb THEN
                progress := (progress - 'batch' - 'cursor') || '{"stage":"FINALIZE"}'::jsonb;
            ELSE
                progress := (progress - 'batch') || jsonb_build_object('cursor', (progress -> 'batch') ->> -1);
            END IF;
        ELSE
            RAISE EXCEPTION 'Organization purge stage changed' USING ERRCODE = 'AD410';
        END CASE;
    END IF;
    UPDATE arden.organization SET deletion_progress = progress WHERE id = p_org;
END;
$$;

CREATE OR REPLACE FUNCTION arden_system.organization_deletion_state(p_admin_id uuid, p_organization_id uuid)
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
           CASE WHEN COALESCE((o.deletion_progress ->> 'failures')::int, 0) >= 5 THEN 'FAILED'
                WHEN o.deletion_progress ? 'error' THEN 'RETRYING' ELSE o.deletion_progress ->> 'stage' END,
           o.status = 'PENDING_DELETION' AND now() < o.delete_after, now()
      FROM arden.organization o WHERE o.id = p_organization_id;
END;
$$;

CREATE FUNCTION arden_system.retry_organization_purge(p_admin uuid, p_org uuid, p_operation uuid, p_request text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    PERFORM arden_system.require_active_root(p_admin);
    UPDATE arden.organization SET deletion_progress = deletion_progress - 'error' - 'failures' - 'retryAfter'
     WHERE id = p_org AND status = 'PURGING' AND deletion_operation_id = p_operation
       AND COALESCE((deletion_progress ->> 'failures')::int, 0) >= 5
       AND NOT (deletion_progress ? 'leaseId');
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization purge changed' USING ERRCODE = 'AD410';
    END IF;
    INSERT INTO arden_system.administration_event (actor_id, event_type, request_id, details)
    VALUES (p_admin, 'ORGANIZATION_DELETION_RETRIED', p_request,
        jsonb_build_object('operationId', p_operation, 'organizationId', p_org));
END;
$$;

CREATE FUNCTION arden_system.organization_deletion_receipts(p_admin uuid, p_operation uuid)
RETURNS TABLE (organization_id uuid, operation_id uuid, completed_at timestamptz, backup_expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    PERFORM arden_system.require_active_root(p_admin);
    RETURN QUERY SELECT (e.details ->> 'organizationId')::uuid, (e.details ->> 'operationId')::uuid, e.occurred_at,
           (e.details ->> 'backupExpiresAt')::timestamptz
      FROM arden_system.administration_event e
     WHERE e.event_type = 'ORGANIZATION_DELETION_COMPLETED'
       AND (p_operation IS NULL OR e.details ->> 'operationId' = p_operation::text)
       AND (e.details ->> 'backupExpiresAt')::timestamptz > now()
     ORDER BY e.occurred_at DESC, e.id LIMIT 100;
END;
$$;

CREATE FUNCTION arden_system.expire_organization_deletion_receipts()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
    DELETE FROM arden_system.administration_event e WHERE e.id IN (
        SELECT id FROM arden_system.administration_event
         WHERE event_type = 'ORGANIZATION_DELETION_COMPLETED'
           AND (details ->> 'backupExpiresAt')::timestamptz <= now()
         ORDER BY occurred_at LIMIT 100 FOR UPDATE SKIP LOCKED);
$$;
-- Narrow exceptions to the existing immutable-row guards. The current user must be the trusted
-- bootstrap executor, and the row must resolve to the organization locked by finalization.
CREATE FUNCTION arden.organization_purge_may_delete(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT current_user = 'postgres'
       AND COALESCE(p_org::text = current_setting('arden.finalizing_organization', true), false);
$$;

CREATE OR REPLACE FUNCTION arden.reject_row_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' AND current_user = 'postgres' AND TG_TABLE_NAME IN
        ('audit_event', 'policy_reader', 'reader_policy', 'review_decision') THEN
        IF TG_TABLE_NAME = 'review_decision' THEN
            IF EXISTS (
                SELECT 1 FROM arden.review_submission s JOIN arden.membership m ON m.id = s.submitted_by_id
                 WHERE s.id = OLD.review_submission_id
                   AND arden.organization_purge_may_delete(COALESCE(s.organization_id, m.organization_id))
            ) THEN RETURN OLD; END IF;
        ELSIF arden.organization_purge_may_delete(OLD.organization_id) THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION '% is immutable: % is not allowed', TG_TABLE_NAME, TG_OP
        USING ERRCODE = '55000';
END;
$function$;

CREATE OR REPLACE FUNCTION arden.reject_maintenance_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' AND current_user = 'postgres'
       AND arden.organization_purge_may_delete(OLD.organization_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'maintenance history is append-only' USING ERRCODE = '55000';
END;
$function$;

CREATE OR REPLACE FUNCTION arden.reject_document_relationship_idempotency_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF TG_OP = 'DELETE' AND current_user = 'postgres'
       AND arden.organization_purge_may_delete(OLD.organization_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'relationship_request_key is append-only' USING ERRCODE = '55000';
END;
$function$;

CREATE OR REPLACE FUNCTION arden.protect_private_draft_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF TG_OP = 'DELETE' AND current_user = 'postgres' AND EXISTS (
        SELECT 1 FROM arden.private_document d JOIN arden.private_workspace w ON w.id = d.workspace_id
          JOIN arden.membership m ON m.id = w.membership_id
         WHERE d.id = OLD.document_id AND arden.organization_purge_may_delete(m.organization_id)
    ) THEN RETURN OLD; END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'private_version is immutable: DELETE is not allowed' USING ERRCODE = '55000';
    END IF;
    IF OLD.sealed_at IS NOT NULL THEN
        RAISE EXCEPTION 'A sealed private note version is immutable' USING ERRCODE = '55000';
    END IF;
    IF (NEW.id, NEW.document_id, NEW.created_by_id, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.document_id, OLD.created_by_id, OLD.created_at) THEN
        RAISE EXCEPTION 'A private note version keeps its identity' USING ERRCODE = '55000';
    END IF;
    IF NEW.version_no < OLD.version_no THEN
        RAISE EXCEPTION 'A private note version number cannot go back' USING ERRCODE = '55000';
    END IF;
    -- A contributed version may only become sealed; its content and number never change.
    IF (NEW.sealed_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM company_document s WHERE s.source_private_version_id = OLD.id)
        OR EXISTS (SELECT 1 FROM review_submission s WHERE s.private_version_id = OLD.id))
       AND (NEW.version_no, NEW.file_uri, NEW.mime_type, NEW.content_hash, NEW.text_uri, NEW.text_content_hash)
           IS DISTINCT FROM (OLD.version_no, OLD.file_uri, OLD.mime_type, OLD.content_hash, OLD.text_uri, OLD.text_content_hash) THEN
        RAISE EXCEPTION 'A contributed private note version is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION arden.protect_working_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF TG_OP = 'DELETE' AND current_user = 'postgres' AND EXISTS (
        SELECT 1 FROM arden.company_document d
         WHERE d.id = OLD.document_id AND arden.organization_purge_may_delete(d.organization_id)
    ) THEN RETURN OLD; END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'working_version is immutable: DELETE is not allowed' USING ERRCODE = '55000';
    END IF;
    IF OLD.sealed_at IS NOT NULL THEN
        RAISE EXCEPTION 'A sealed working version is immutable' USING ERRCODE = '55000';
    END IF;
    IF (NEW.id, NEW.document_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.document_id, OLD.created_at) THEN
        RAISE EXCEPTION 'A working version keeps its identity' USING ERRCODE = '55000';
    END IF;
    IF NEW.version_no < OLD.version_no THEN
        RAISE EXCEPTION 'A working version number cannot go back' USING ERRCODE = '55000';
    END IF;
    -- Sealing, or a version a submission already uses, never changes content or number.
    IF (NEW.sealed_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM review_submission s WHERE s.working_version_id = OLD.id))
       AND (NEW.version_no, NEW.file_uri, NEW.mime_type, NEW.content_hash, NEW.size_bytes)
           IS DISTINCT FROM (OLD.version_no, OLD.file_uri, OLD.mime_type, OLD.content_hash, OLD.size_bytes) THEN
        RAISE EXCEPTION 'A submitted working version is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION arden.protect_published_version_content()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' AND current_user = 'postgres' AND EXISTS (
        SELECT 1 FROM arden.company_document d
         WHERE d.id = OLD.document_id AND arden.organization_purge_may_delete(d.organization_id)
    ) THEN RETURN OLD; END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'published_version is immutable: DELETE is not allowed'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.review_submission_id IS DISTINCT FROM OLD.review_submission_id
       OR NEW.knowledge_base_id IS DISTINCT FROM OLD.knowledge_base_id
       OR NEW.published_by_id IS DISTINCT FROM OLD.published_by_id
       OR NEW.author_id IS DISTINCT FROM OLD.author_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.version_no IS DISTINCT FROM OLD.version_no
       OR NEW.file_uri IS DISTINCT FROM OLD.file_uri
       OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
       OR NEW.published_at IS DISTINCT FROM OLD.published_at THEN
        RAISE EXCEPTION 'Published content and provenance are immutable; create a new version instead'
            USING ERRCODE = '55000';
    END IF;

    -- index_status and owner_department_id (via explicit audited transfer) remain updatable.
    RETURN NEW;
END;
$function$;

CREATE FUNCTION arden_system.finalize_organization_purge(p_org uuid, p_operation uuid, p_lease uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    progress jsonb := arden_system.lock_organization_purge(p_org, p_operation, p_lease);
    v_org arden.organization%ROWTYPE;
    finished timestamptz;
BEGIN
    IF progress ->> 'stage' <> 'FINALIZE' THEN
        RAISE EXCEPTION 'Organization purge stage changed' USING ERRCODE = 'AD410';
    END IF;
    SELECT * INTO STRICT v_org FROM arden.organization WHERE id = p_org;
    PERFORM set_config('arden.finalizing_organization', p_org::text, true);
    SET CONSTRAINTS arden.fk_shared_draft_published_source, arden.fk_shared_submission_target_publication,
        arden.fk_submission_base_publication, arden.fk_organization_direct_share_editor DEFERRED;

    DELETE FROM arden.audit_event WHERE organization_id = p_org;
    DELETE FROM arden.notification WHERE organization_id = p_org; -- outbox cascades
    DELETE FROM arden.case_link WHERE organization_id = p_org;
    DELETE FROM arden.case_analysis WHERE organization_id = p_org;
    DELETE FROM arden.case_event WHERE organization_id = p_org;
    DELETE FROM arden.case_intake_key WHERE organization_id = p_org;
    DELETE FROM arden.maintenance_case WHERE organization_id = p_org;

    DELETE FROM arden.turn_evidence WHERE organization_id = p_org;
    DELETE FROM arden.turn_display_source WHERE organization_id = p_org;
    DELETE FROM arden.conversation_turn WHERE organization_id = p_org;
    DELETE FROM arden.conversation WHERE organization_id = p_org;
    DELETE FROM arden.answer_feedback WHERE organization_id = p_org;
    DELETE FROM arden.answer_result WHERE organization_id = p_org;
    DELETE FROM arden.ai_usage WHERE organization_id = p_org;

    DELETE FROM arden.direct_share WHERE organization_id = p_org;
    DELETE FROM arden.document_relationship WHERE organization_id = p_org;
    DELETE FROM arden.relationship_request_key WHERE organization_id = p_org;
    DELETE FROM arden.handbook_placement WHERE organization_id = p_org;
    DELETE FROM arden.handbook WHERE organization_id = p_org;
    DELETE FROM arden.publication_renewal WHERE organization_id = p_org;
    DELETE FROM arden.inspection WHERE organization_id = p_org;
    DELETE FROM arden.current_publication WHERE organization_id = p_org;
    DELETE FROM arden.index_generation WHERE organization_id = p_org;
    DELETE FROM arden.published_version p USING arden.company_document d
     WHERE p.document_id = d.id AND d.organization_id = p_org;
    DELETE FROM arden.review_decision d USING arden.review_submission s, arden.membership m
     WHERE d.review_submission_id = s.id AND m.id = s.submitted_by_id
       AND COALESCE(s.organization_id, m.organization_id) = p_org;
    DELETE FROM arden.review_submission s USING arden.membership m
     WHERE m.id = s.submitted_by_id AND COALESCE(s.organization_id, m.organization_id) = p_org;
    DELETE FROM arden.working_version v USING arden.company_document d
     WHERE v.document_id = d.id AND d.organization_id = p_org;
    DELETE FROM arden.company_document WHERE organization_id = p_org;

    DELETE FROM arden.private_version v USING arden.private_document d, arden.private_workspace w, arden.membership m
     WHERE v.document_id = d.id AND d.workspace_id = w.id AND w.membership_id = m.id AND m.organization_id = p_org;
    DELETE FROM arden.private_document d USING arden.private_workspace w, arden.membership m
     WHERE d.workspace_id = w.id AND w.membership_id = m.id AND m.organization_id = p_org;
    DELETE FROM arden.private_folder f USING arden.private_workspace w, arden.membership m
     WHERE f.workspace_id = w.id AND w.membership_id = m.id AND m.organization_id = p_org;
    DELETE FROM arden.private_workspace w USING arden.membership m WHERE w.membership_id = m.id AND m.organization_id = p_org;

    DELETE FROM arden.policy_reader WHERE organization_id = p_org;
    DELETE FROM arden.reader_policy WHERE organization_id = p_org;
    DELETE FROM arden.knowledge_base WHERE organization_id = p_org;
    DELETE FROM arden.reviewer_grant WHERE organization_id = p_org;
    DELETE FROM arden.role_assignment a USING arden.membership m WHERE a.membership_id = m.id AND m.organization_id = p_org;
    DELETE FROM arden.access_scope WHERE organization_id = p_org;
    DELETE FROM arden.invitation WHERE organization_id = p_org;
    DELETE FROM arden.department_membership a USING arden.membership m WHERE a.membership_id = m.id AND m.organization_id = p_org;
    DELETE FROM arden.department WHERE organization_id = p_org;
    DELETE FROM arden.role WHERE organization_id = p_org; -- role_permission cascades
    DELETE FROM arden.membership WHERE organization_id = p_org;
    DELETE FROM arden.organization WHERE id = p_org;
    SET CONSTRAINTS arden.fk_shared_draft_published_source, arden.fk_shared_submission_target_publication,
        arden.fk_submission_base_publication, arden.fk_organization_direct_share_editor IMMEDIATE;
    PERFORM set_config('arden.finalizing_organization', '', true);

    finished := clock_timestamp();
    DELETE FROM arden_system.administration_event WHERE details ->> 'organizationId' = p_org::text;
    INSERT INTO arden_system.administration_event (actor_id, event_type, request_id, details, occurred_at)
    VALUES (v_org.deletion_requested_by_id, 'ORGANIZATION_DELETION_COMPLETED', p_operation::text,
        jsonb_build_object('organizationId', p_org, 'operationId', p_operation,
           'requestedAt', v_org.deletion_requested_at, 'deleteAfter', v_org.delete_after,
           'backupExpiresAt', ((finished AT TIME ZONE 'UTC') + interval '6 months') AT TIME ZONE 'UTC'), finished);
END;
$$;

REVOKE ALL ON FUNCTION arden_system.claim_organization_purge(),
    arden_system.prepare_organization_purge_files(uuid, uuid, uuid),
    arden_system.advance_organization_purge(uuid, uuid, uuid, text),
    arden_system.finalize_organization_purge(uuid, uuid, uuid),
    arden_system.expire_organization_deletion_receipts(),
    arden_system.organization_deletion_receipts(uuid, uuid),
    arden_system.retry_organization_purge(uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.claim_organization_purge(),
    arden_system.prepare_organization_purge_files(uuid, uuid, uuid),
    arden_system.advance_organization_purge(uuid, uuid, uuid, text),
    arden_system.finalize_organization_purge(uuid, uuid, uuid),
    arden_system.expire_organization_deletion_receipts() TO arden_organization_purge_worker;
GRANT EXECUTE ON FUNCTION arden_system.organization_deletion_receipts(uuid, uuid),
    arden_system.retry_organization_purge(uuid, uuid, uuid, text) TO arden_system_auth;

CREATE OR REPLACE FUNCTION arden_system.schedule_organization_deletion(p_admin_id uuid, p_organization_id uuid,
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

    -- A deterministic, opaque operation id lets a minimal completion receipt reconcile a late
    -- request without retaining the scheduled event or a separate idempotency hash after purge.
    v_operation := (substr(v_key_hash, 1, 8) || '-' || substr(v_key_hash, 9, 4)
        || '-4' || substr(v_key_hash, 14, 3) || '-8' || substr(v_key_hash, 18, 3)
        || '-' || substr(v_key_hash, 21, 12))::uuid;
    SELECT * INTO v_prior FROM arden_system.administration_event e
     WHERE e.event_type = 'ORGANIZATION_DELETION_COMPLETED' AND e.details ->> 'operationId' = v_operation::text;
    IF FOUND THEN
        IF v_prior.actor_id IS DISTINCT FROM p_admin_id OR v_prior.details ->> 'organizationId' <> p_organization_id::text THEN
            RAISE EXCEPTION 'Idempotency key was used for another request' USING ERRCODE = 'AD411';
        END IF;
        RETURN QUERY SELECT v_operation, 'DELETED'::text, (v_prior.details ->> 'requestedAt')::timestamptz,
            (v_prior.details ->> 'deleteAfter')::timestamptz, true;
        RETURN;
    END IF;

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

CREATE FUNCTION arden_system.organization_deletion_ledger_entry(p_admin uuid, p_org uuid, p_operation uuid)
RETURNS TABLE (root_id uuid, requested_at timestamptz, delete_after timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    PERFORM arden_system.require_active_root(p_admin);
    RETURN QUERY SELECT e.actor_id, (e.details ->> 'requestedAt')::timestamptz,
           (e.details ->> 'deleteAfter')::timestamptz
      FROM arden_system.administration_event e WHERE e.event_type = 'ORGANIZATION_DELETION_SCHEDULED'
       AND e.details ->> 'organizationId' = p_org::text AND e.details ->> 'operationId' = p_operation::text
      LIMIT 1;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.organization_deletion_ledger_entry(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.organization_deletion_ledger_entry(uuid, uuid, uuid) TO arden_system_auth;
CREATE FUNCTION arden.organization_response_closed(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT NOT EXISTS (
        SELECT 1 FROM arden.organization WHERE id = p_org AND status NOT IN ('PENDING_DELETION', 'PURGING')
    );
$$;
REVOKE ALL ON FUNCTION arden.organization_response_closed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.organization_response_closed(uuid) TO arden_runtime;

CREATE OR REPLACE FUNCTION arden.guard_organization_lifecycle()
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
            IF clock_timestamp() >= OLD.delete_after AND NOT (current_user = 'postgres'
                  AND current_setting('arden.restoring_organization', true) IS NOT DISTINCT FROM OLD.id::text) THEN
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
        IF NEW.deletion_previous_status IS DISTINCT FROM OLD.status OR (NEW.deletion_requested_at <> now() AND NOT (
             current_user = 'postgres' AND COALESCE(current_setting('arden.restoring_organization', true), '') = NEW.id::text)) THEN
            RAISE EXCEPTION 'Deletion must record the current state and time' USING ERRCODE = '55000';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
-- Refuse an obviously stale restored database when the protected ledger is configured.
CREATE FUNCTION arden_system.organization_restore_matches_ledger(p_entries jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
    SELECT NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p_entries) AS l(organization uuid, operation uuid, outcome text)
         JOIN arden.organization o ON o.id = l.organization
        WHERE CASE l.outcome
            WHEN 'CANCELLED' THEN o.deletion_operation_id = l.operation
            WHEN 'REAPPLY' THEN o.deletion_operation_id IS DISTINCT FROM l.operation
            ELSE true
        END
    );
$$;
REVOKE ALL ON FUNCTION arden_system.organization_restore_matches_ledger(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.organization_restore_matches_ledger(jsonb) TO arden_organization_purge_worker;
