SET search_path TO arden, public;

-- Decision 0045 (aligned with 0032, 0037, 0040, 0041, 0043):
--   1. Root has full Flow 4 Maintenance authority (including Root-authored versions, audited with
--      selfApproved = true); IAM admins holding IAM_SELF_APPROVAL may claim and resolve cases pinned
--      to versions they authored (without needing a reviewer_grant, audited with selfApproved = true);
--      IAM_DOCUMENT_GOVERNANCE without a matching reviewer_grant remains triage/reassignment only.
--   2. Real UTC-inclusive ADR 0032 expiration enforcement in maintenance_publication_proof (using
--      publication_expiration_date normalized to exclusive end-of-day UTC) plus pinned_expired and
--      current_author_id outputs for server-side decideNoChange and remedy-author COI enforcement.
--   3. Public version_label and expiration_date on list_maintenance_document_versions (VH-08).
--   4. Hybrid similar Maintenance case linking on existing case_link (7 new columns, 0 new tables,
--      0 new PostgreSQL extensions) plus reviewed SECURITY DEFINER maintenance_auto_link_similar_cases.
--   5. Extend case_event.event_type CHECK ('LINK_UPDATED') and ai_usage.operation CHECK
--      ('MAINTENANCE_SIMILARITY', 'DRAFT_SUMMARY').
--   6. Harden maintenance_case_update (no SQL claim-steal), maintenance_event_read/insert,
--      maintenance_analysis_assignee (active review eligibility required), and
--      maintenance_case_link_tenant RLS policies; align list_governance_publications open-case
--      counts across both origins; update record_root_document_view to notify current version author.
--
-- Operator-class migration: apply as the trusted superuser (like 0108/0109). Adds one reviewed
-- SECURITY DEFINER routine (maintenance_auto_link_similar_cases(uuid)); recreates two existing
-- Maintenance SECURITY DEFINER routines with extended output columns and preserves all grants.

-- 1. Extend case_link in place (7 new columns, 0 new tables, 0 new extensions).
ALTER TABLE case_link
    ADD COLUMN link_origin text NOT NULL DEFAULT 'MANUAL'
        CHECK (link_origin IN ('MANUAL', 'SYSTEM_SUGGESTED')),
    ADD COLUMN state text NOT NULL DEFAULT 'ACTIVE'
        CHECK (state IN ('ACTIVE', 'DISMISSED')),
    ADD COLUMN similarity_score real
        CHECK (similarity_score IS NULL OR (similarity_score >= 0 AND similarity_score <= 1)),
    ADD COLUMN confirmed_by_id uuid,
    ADD COLUMN confirmed_at timestamptz,
    ADD COLUMN dismissed_by_id uuid,
    ADD COLUMN dismissed_at timestamptz,
    ADD CONSTRAINT fk_case_link_confirmed_by FOREIGN KEY (confirmed_by_id, organization_id)
        REFERENCES membership (id, organization_id),
    ADD CONSTRAINT fk_case_link_dismissed_by FOREIGN KEY (dismissed_by_id, organization_id)
        REFERENCES membership (id, organization_id);

GRANT UPDATE ON case_link TO arden_runtime;

CREATE INDEX ix_case_link_active_org
    ON case_link (organization_id, left_case_id, right_case_id)
    WHERE state = 'ACTIVE';

-- 2. Extend case_event.event_type CHECK with 'LINK_UPDATED'.
DO $update_case_event_check$
DECLARE
    constraint_name text;
BEGIN
    SELECT c.conname INTO constraint_name
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'arden'
       AND t.relname = 'case_event'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%SUBMITTED%'
       AND pg_get_constraintdef(c.oid) LIKE '%MESSAGE%'
     LIMIT 1;
    IF constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE arden.case_event DROP CONSTRAINT %I', constraint_name);
    END IF;
END;
$update_case_event_check$;

ALTER TABLE case_event ADD CONSTRAINT ck_case_event_event_type CHECK (event_type IN (
    'SUBMITTED', 'CLAIMED', 'REASSIGNED', 'RESOLVED', 'IMPORTED', 'MESSAGE', 'LINK_UPDATED'));

-- 3. Extend ai_usage.operation CHECK with 'MAINTENANCE_SIMILARITY' and 'DRAFT_SUMMARY'.
DO $update_ai_usage_check$
DECLARE
    constraint_name text;
BEGIN
    SELECT c.conname INTO constraint_name
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'arden'
       AND t.relname = 'ai_usage'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%MAINTENANCE_ANALYSIS%'
     LIMIT 1;
    IF constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE arden.ai_usage DROP CONSTRAINT %I', constraint_name);
    END IF;
END;
$update_ai_usage_check$;

ALTER TABLE ai_usage ADD CONSTRAINT ck_ai_usage_operation CHECK (operation IN (
    'CHAT_RETRIEVAL', 'CHAT_GENERATION', 'READER_QUESTION_RETRIEVAL',
    'READER_QUESTION_GENERATION', 'READER_SUMMARY', 'INDEX_EMBEDDING',
    'MAINTENANCE_ANALYSIS', 'MAINTENANCE_SIMILARITY', 'DRAFT_SUMMARY'));

-- 4. Governance & review-eligibility alignment (ADR 0041 + ADR 0043 + ADR 0045).
-- Root is eligible for every version in the organization (including Root's own).
-- An IAM admin holding IAM_SELF_APPROVAL is eligible strictly for versions they authored without
-- needing a reviewer_grant (never broadening access to other people's cases).
-- Everyone else requires an active matching reviewer_grant AND cannot review their own version.
CREATE OR REPLACE FUNCTION arden.maintenance_reviewer_eligible(p_membership_id uuid, p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_membership_id IS NOT NULL AND EXISTS (
        SELECT 1
          FROM published_version pv
          JOIN company_document d ON d.id = pv.document_id
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
          JOIN membership om ON om.id = p_membership_id
           AND om.organization_id = d.organization_id AND om.status = 'ACTIVE'
          JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
          JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
         WHERE pv.id = p_version_id
           AND (
               iam_membership_has_permission(om.id, d.organization_id, 'ROOT')
               OR (
                   pv.author_id = om.id
                   AND org_admin_marker_held(om.id, d.organization_id)
                   AND iam_membership_has_permission(om.id, d.organization_id, 'IAM_SELF_APPROVAL')
               )
               OR (
                   pv.author_id IS DISTINCT FROM om.id
                   AND maintenance_reviewer_covers(om.id, pv.id)
               )
           )
    );
$function$;

CREATE OR REPLACE FUNCTION arden.maintenance_case_visible(p_organization_id uuid, p_reporter uuid, p_assignee uuid,
    p_author uuid, p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT maintenance_actor_membership(p_organization_id) IS NOT NULL
       AND (
            maintenance_actor_membership(p_organization_id) = p_reporter
            OR maintenance_actor_membership(p_organization_id) = p_assignee
            OR (maintenance_actor_is_admin(p_organization_id)
                AND (maintenance_actor_membership(p_organization_id) IS DISTINCT FROM p_author
                     OR iam_membership_has_permission(maintenance_actor_membership(p_organization_id), p_organization_id, 'ROOT')))
            OR maintenance_actor_can_review_version(p_version_id));
$function$;

-- Reassignment picker and write target independent active grant-holding reviewers (never Root, never author).
CREATE OR REPLACE FUNCTION arden.list_maintenance_eligible_reviewers(p_version_id uuid)
 RETURNS TABLE(membership_id uuid, display_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
BEGIN
    IF NOT governance_is_org_admin(governance_actor_membership(org), org) THEN RETURN; END IF;
    RETURN QUERY
    SELECT om.id AS membership_id, COALESCE(NULLIF(btrim(ua.full_name), ''), ua.email)
      FROM membership om
      JOIN account ua ON ua.id = om.account_id
     WHERE om.organization_id = org
       AND NOT iam_membership_has_permission(om.id, org, 'ROOT')
       AND EXISTS (SELECT 1 FROM reviewer_grant g WHERE g.reviewer_id = om.id AND g.organization_id = org)
       AND maintenance_reviewer_covers(om.id, p_version_id)
       AND NOT EXISTS (SELECT 1 FROM published_version pv WHERE pv.id = p_version_id AND pv.author_id = om.id)
     ORDER BY 2, 1;
END;
$function$;

CREATE OR REPLACE FUNCTION arden.maintenance_membership_can_review_version(p_membership_id uuid, p_version_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
BEGIN
    IF NOT governance_is_org_admin(governance_actor_membership(org), org) THEN RETURN false; END IF;
    IF iam_membership_has_permission(p_membership_id, org, 'ROOT') THEN RETURN false; END IF;
    RETURN maintenance_reviewer_covers(p_membership_id, p_version_id)
       AND NOT EXISTS (SELECT 1 FROM published_version pv WHERE pv.id = p_version_id AND pv.author_id = p_membership_id);
END;
$function$;

-- Fallback submission notices: eligible non-Root reviewers first -> non-author IAM_DOCUMENT_GOVERNANCE
-- admins second -> Root only when neither exists (preventing Root notice spam and author-admin dead-ends).
CREATE OR REPLACE FUNCTION arden.enqueue_maintenance_submission_notices()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    submitted maintenance_case%ROWTYPE;
    actor uuid := governance_actor_membership(NEW.organization_id);
BEGIN
    IF actor IS NULL OR actor IS DISTINCT FROM NEW.actor_id THEN RETURN NEW; END IF;
    SELECT c.* INTO submitted
      FROM maintenance_case c
     WHERE c.organization_id = NEW.organization_id AND c.id = NEW.case_id
       AND c.reporter_status = 'Submitted'
       AND ((c.origin = 'READER_REPORT' AND c.reporter_id = actor)
         OR (c.origin = 'REVIEWER_INTAKE' AND maintenance_reviewer_eligible(actor, c.published_version_id)));
    IF NOT FOUND THEN RETURN NEW; END IF;

    WITH active_members AS (
        SELECT m.id AS membership_id FROM membership m
          JOIN account u ON u.id = m.account_id AND u.status = 'ACTIVE'
         WHERE m.organization_id = submitted.organization_id AND m.status = 'ACTIVE'
    ), eligible AS (
        SELECT m.membership_id FROM active_members m
         WHERE m.membership_id IS DISTINCT FROM submitted.reporter_id
           AND NOT iam_membership_has_permission(m.membership_id, submitted.organization_id, 'ROOT')
           AND maintenance_reviewer_eligible(m.membership_id, submitted.published_version_id)
    ), governance_admins AS (
        SELECT m.membership_id FROM active_members m
         WHERE m.membership_id IS DISTINCT FROM submitted.reporter_id
           AND m.membership_id IS DISTINCT FROM submitted.author_id
           AND NOT iam_membership_has_permission(m.membership_id, submitted.organization_id, 'ROOT')
           AND governance_is_org_admin(m.membership_id, submitted.organization_id)
    ), root_fallback AS (
        SELECT m.membership_id FROM active_members m
         WHERE m.membership_id IS DISTINCT FROM submitted.reporter_id
           AND iam_membership_has_permission(m.membership_id, submitted.organization_id, 'ROOT')
    ), targets AS (
        SELECT membership_id FROM eligible
        UNION ALL
        SELECT membership_id FROM governance_admins
         WHERE NOT EXISTS (SELECT 1 FROM eligible)
        UNION ALL
        SELECT membership_id FROM root_fallback
         WHERE NOT EXISTS (SELECT 1 FROM eligible)
           AND NOT EXISTS (SELECT 1 FROM governance_admins)
    ), inserted AS (
        INSERT INTO notification (organization_id, recipient_id, event_key,
            event_type, resource_type, resource_id, message)
        SELECT submitted.organization_id, t.membership_id, 'maintenance:submitted:' || submitted.id,
               'MAINTENANCE_CASE_UPDATED', 'MAINTENANCE_CASE', submitted.id,
               'A maintenance case is waiting for review.'
          FROM targets t
        ON CONFLICT (event_key, recipient_id) DO NOTHING
        RETURNING id AS notification_id, organization_id
    )
    INSERT INTO notification_outbox (notification_id, organization_id)
    SELECT notification_id, organization_id FROM inserted;
    RETURN NEW;
END;
$function$;

-- 5. Content reading, version labels (VH-08), Root B4 author resolution & UTC-inclusive expiration proof.
CREATE OR REPLACE FUNCTION arden.maintenance_version_source(p_published_version_id uuid)
 RETURNS TABLE(document_id uuid, content_uri text, content_hash text, mime_type text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
BEGIN
    IF actor IS NULL THEN RETURN; END IF;
    IF NOT iam_membership_has_permission(actor, org, 'ROOT')
       AND NOT maintenance_reviewer_covers(actor, p_published_version_id)
       AND NOT EXISTS (
           SELECT 1 FROM published_version pv
            WHERE pv.id = p_published_version_id
              AND (pv.author_id = actor
                   OR (pv.reader_policy_id IS NOT NULL
                       AND actor_in_reader_selection(pv.reader_policy_id)
                       AND EXISTS (
                           SELECT 1 FROM maintenance_case c
                            WHERE c.document_id = pv.document_id
                              AND c.organization_id = org
                              AND c.assignee_id = actor
                              AND maintenance_reviewer_eligible(actor, c.published_version_id))))) THEN
        RETURN;
    END IF;
    RETURN QUERY
    SELECT pv.document_id AS shared_draft_id, pv.file_uri AS content_uri, pv.content_hash,
           COALESCE(s.mime_type, 'text/plain')
      FROM published_version pv
      JOIN company_document d ON d.id = pv.document_id AND d.organization_id = org
      LEFT JOIN review_submission s ON s.id = pv.review_submission_id
     WHERE pv.id = p_published_version_id;
END;
$function$;

DROP FUNCTION arden.list_maintenance_document_versions(uuid, uuid);
CREATE FUNCTION arden.list_maintenance_document_versions(p_document_id uuid, p_pinned_version_id uuid)
 RETURNS TABLE(
     published_version_id uuid,
     version_no integer,
     version_label text,
     published_at timestamp with time zone,
     is_current boolean,
     expiration_date date
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
BEGIN
    IF actor IS NULL OR NOT EXISTS (
        SELECT 1 FROM published_version pv
          JOIN company_document d ON d.id = pv.document_id AND d.organization_id = org
         WHERE pv.id = p_pinned_version_id AND pv.document_id = p_document_id) THEN
        RETURN;
    END IF;
    IF NOT maintenance_reviewer_eligible(actor, p_pinned_version_id)
       AND NOT (governance_is_org_admin(actor, org)
                AND NOT EXISTS (SELECT 1 FROM published_version pv
                                 WHERE pv.id = p_pinned_version_id AND pv.author_id = actor)) THEN
        RETURN;
    END IF;
    RETURN QUERY
    WITH chosen AS (
        (SELECT pv.id AS published_version_id FROM published_version pv
          WHERE pv.document_id = p_document_id ORDER BY pv.version_no DESC, pv.published_at DESC LIMIT 49)
        UNION
        SELECT p_pinned_version_id)
    SELECT pv.id AS published_version_id,
           pv.version_no,
           COALESCE(NULLIF(btrim(pv.metadata ->> 'version'), ''), NULLIF(btrim(s.metadata ->> 'version'), '')) AS version_label,
           pv.published_at,
           EXISTS (SELECT 1 FROM current_publication cp
             WHERE cp.published_version_id = pv.id AND cp.document_id = p_document_id
               AND cp.organization_id = org),
           publication_expiration_date(pv.id, pv.metadata) AS expiration_date
      FROM published_version pv
      JOIN chosen ON chosen.published_version_id = pv.id
      LEFT JOIN review_submission s ON s.id = pv.review_submission_id
     ORDER BY pv.version_no, pv.published_at;
END;
$function$;
REVOKE ALL ON FUNCTION arden.list_maintenance_document_versions(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.list_maintenance_document_versions(uuid, uuid) TO arden_runtime;

DROP FUNCTION arden.maintenance_publication_proof(uuid, uuid);
CREATE FUNCTION arden.maintenance_publication_proof(p_document_id uuid, p_reported_version_id uuid)
 RETURNS TABLE(
     current_version_id uuid,
     current_version_no integer,
     reported_version_no integer,
     valid_from timestamp with time zone,
     valid_until timestamp with time zone,
     status text,
     request_type text,
     publication_state text,
     rejected boolean,
     withdrawn_version_id uuid,
     current_author_id uuid,
     pinned_expired boolean
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
    reported published_version%ROWTYPE;
    current_row record;
    was_rejected boolean;
    taken_down uuid;
    reported_expires date;
    is_pinned_expired boolean;
    today_utc date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
    IF actor IS NULL THEN RETURN; END IF;
    SELECT pv.* INTO reported
      FROM published_version pv
      JOIN company_document d ON d.id = pv.document_id AND d.organization_id = org
     WHERE pv.id = p_reported_version_id AND pv.document_id = p_document_id;
    IF NOT FOUND THEN RETURN; END IF;
    IF NOT maintenance_reviewer_eligible(actor, p_reported_version_id)
       AND NOT (governance_is_org_admin(actor, org) AND reported.author_id IS DISTINCT FROM actor) THEN
        RETURN;
    END IF;
    reported_expires := publication_expiration_date(reported.id, reported.metadata);
    is_pinned_expired := (reported_expires IS NOT NULL AND reported_expires < today_utc);

    was_rejected := EXISTS (
        SELECT 1 FROM review_submission rejected_submission
         WHERE rejected_submission.document_id = p_document_id AND rejected_submission.organization_id = org
           AND rejected_submission.status = 'REJECTED'
           AND rejected_submission.request_type IN ('CONTENT', 'WITHDRAWAL'));
    SELECT pv.id AS published_version_id,
           pv.version_no,
           GREATEST(pv.valid_from, pv.published_at) AS valid_from,
           CASE
               WHEN publication_expiration_date(pv.id, pv.metadata) IS NOT NULL
                   THEN ((publication_expiration_date(pv.id, pv.metadata) + 1)::timestamp AT TIME ZONE 'UTC')
               ELSE pv.valid_until
           END AS effective_valid_until,
           s.status,
           s.request_type,
           s.publication_state,
           pv.author_id
      INTO current_row
      FROM current_publication cp
      JOIN published_version pv ON pv.id = cp.published_version_id
      JOIN review_submission s ON s.id = pv.review_submission_id
     WHERE cp.document_id = p_document_id AND cp.organization_id = org;
    IF NOT FOUND THEN
        SELECT pv.id AS published_version_id INTO taken_down
          FROM published_version pv
          JOIN review_submission s ON s.id = pv.review_submission_id
         WHERE pv.document_id = p_document_id AND s.organization_id = org
           AND s.publication_state = 'WITHDRAWN' AND pv.version_no >= reported.version_no
         ORDER BY pv.version_no DESC LIMIT 1;
        RETURN QUERY SELECT NULL::uuid, NULL::integer, reported.version_no, NULL::timestamptz, NULL::timestamptz,
            NULL::text, NULL::text, NULL::text, was_rejected, taken_down, NULL::uuid, is_pinned_expired;
        RETURN;
    END IF;
    RETURN QUERY SELECT current_row.published_version_id, current_row.version_no, reported.version_no,
        current_row.valid_from, current_row.effective_valid_until, current_row.status, current_row.request_type,
        current_row.publication_state, was_rejected, NULL::uuid, current_row.author_id, is_pinned_expired;
END;
$function$;
REVOKE ALL ON FUNCTION arden.maintenance_publication_proof(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.maintenance_publication_proof(uuid, uuid) TO arden_runtime;

-- Allow runtime Maintenance transactions to inspect org_admin_marker_held (SECURITY INVOKER) alongside iam_membership_has_permission.
GRANT EXECUTE ON FUNCTION arden.org_admin_marker_held(uuid, uuid) TO arden_runtime;

-- Batched SECURITY DEFINER expiry check so non-reader reviewers and governance admins see accurate
-- pinnedVersionExpired state on queue and case views under FORCE RLS on published_version (ADR 0032/0045).
CREATE OR REPLACE FUNCTION arden.maintenance_versions_expired(p_version_ids uuid[])
 RETURNS TABLE(published_version_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    today_utc date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
    IF actor IS NULL OR p_version_ids IS NULL OR cardinality(p_version_ids) = 0 THEN RETURN; END IF;
    RETURN QUERY
    SELECT pv.id
      FROM published_version pv
      JOIN company_document d ON d.id = pv.document_id AND d.organization_id = org
     WHERE pv.id = ANY(p_version_ids)
       AND publication_expiration_date(pv.id, pv.metadata) IS NOT NULL
       AND publication_expiration_date(pv.id, pv.metadata) < today_utc
       AND (
           maintenance_reviewer_eligible(actor, pv.id)
           OR (governance_is_org_admin(actor, org)
               AND (pv.author_id IS DISTINCT FROM actor OR iam_membership_has_permission(actor, org, 'ROOT')))
           OR EXISTS (
               SELECT 1 FROM current_publication cp
                WHERE cp.document_id = pv.document_id
                  AND cp.organization_id = org
                  AND cp.reader_policy_id IS NOT NULL
                  AND actor_in_reader_selection(cp.reader_policy_id)
           )
       );
END;
$function$;
REVOKE ALL ON FUNCTION arden.maintenance_versions_expired(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.maintenance_versions_expired(uuid[]) TO arden_runtime;

-- Root B4: notify current published_version.author_id (fallback to opened version / document author).
CREATE OR REPLACE FUNCTION arden.record_root_document_view(p_published_version_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
    version_row record;
    recipient_author uuid;
BEGIN
    IF actor IS NULL OR NOT iam_membership_has_permission(actor, org, 'ROOT') THEN
        RAISE EXCEPTION 'Root access is required' USING ERRCODE = '42501';
    END IF;
    SELECT pv.id, pv.title, pv.author_id, pv.document_id, d.author_id AS document_author_id,
           (SELECT cpv.author_id
              FROM current_publication cp
              JOIN published_version cpv ON cpv.id = cp.published_version_id
             WHERE cp.document_id = pv.document_id AND cp.organization_id = org
             LIMIT 1) AS current_author_id
      INTO version_row
      FROM published_version pv
      JOIN review_submission s ON s.id = pv.review_submission_id
      JOIN company_document d ON d.id = pv.document_id AND d.organization_id = org
     WHERE pv.id = p_published_version_id AND s.organization_id = org;
    IF NOT FOUND THEN RAISE EXCEPTION 'Publication not found' USING ERRCODE = 'P0002'; END IF;
    recipient_author := COALESCE(version_row.current_author_id, version_row.author_id, version_row.document_author_id);
    IF recipient_author IS NULL OR recipient_author = actor THEN RETURN false; END IF;
    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (org, actor, 'KNOWLEDGE_ROOT_DOCUMENT_OPENED', 'SUCCESS', jsonb_build_object(
        'documentId', version_row.document_id, 'publishedVersionId', version_row.id));
    PERFORM insert_admin_notice(org, recipient_author,
        'root-view:' || version_row.document_id::text || ':' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
        'DOCUMENT_INSPECTED', 'DOCUMENT', version_row.document_id, version_row.title, 'Root', NULL);
    RETURN true;
END;
$function$;

-- Standardize Governance open-case count to both origins (READER_REPORT + REVIEWER_INTAKE) across
-- physical open statuses ('Submitted', 'In Progress') per document_id.
CREATE OR REPLACE FUNCTION arden.list_governance_publications()
 RETURNS TABLE(document_id uuid, published_version_id uuid, title text, responsible_department_id uuid,
     reader_mode text, reader_department_id uuid, version_label text, snapshot_version_no integer,
     published_at timestamp with time zone, open_reports integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
BEGIN
    IF NOT governance_is_org_admin(actor, org) THEN
        RAISE EXCEPTION 'Organization administration required' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT g.shared_draft_id, g.published_version_id, g.title, g.responsible_department_id, g.reader_mode,
           g.reader_department_id, g.version_label, g.snapshot_version_no, g.published_at,
           (SELECT count(*)::integer FROM maintenance_case r
             WHERE r.organization_id = g.organization_id AND r.document_id = g.shared_draft_id
               AND r.reporter_status IN ('Submitted', 'In Progress'))
      FROM governance_current_publication g
     WHERE g.organization_id = org
     ORDER BY g.published_at DESC, g.shared_draft_id
     LIMIT 1000;
END;
$function$;

-- 6. Synchronous intake similar-case matcher (reviewed SECURITY DEFINER; returns void so zero
--    link existence, counts or metadata ever leak back to reporters). Matches strictly within the
--    exact (organization_id, document_id, review_department_id, reader_mode, pv.classification)
--    across open cases using built-in PostgreSQL full-text search + token/anchor overlap (0 extensions).
CREATE FUNCTION arden.maintenance_auto_link_similar_cases(p_case_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    src record;
    src_mode text;
    src_tokens text[];
    cand record;
    cand_tokens text[];
    overlap_count integer;
    union_count integer;
    jaccard real;
    fts_rank real;
    anchor_bonus real;
    score real;
    v_left uuid;
    v_right uuid;
BEGIN
    IF actor IS NULL THEN RETURN; END IF;
    SELECT c.id, c.organization_id, c.document_id, c.published_version_id, c.review_department_id,
           pv.classification AS pv_classification, c.description, c.anchor_page, c.anchor_passage
      INTO src
      FROM maintenance_case c
      JOIN published_version pv ON pv.id = c.published_version_id
     WHERE c.id = p_case_id
       AND c.organization_id = org
       AND c.reporter_status IN ('Submitted', 'In Progress')
       AND (c.reporter_id = actor OR maintenance_reviewer_eligible(actor, c.published_version_id));
    IF NOT FOUND THEN RETURN; END IF;

    src_mode := maintenance_version_reader_mode(src.published_version_id);
    SELECT COALESCE(array_agg(DISTINCT w), ARRAY[]::text[]) INTO src_tokens
      FROM regexp_split_to_table(lower(COALESCE(src.description, '') || ' ' || COALESCE(src.anchor_passage, '')), '[^[:alnum:]]+') w
     WHERE length(w) >= 3;

    FOR cand IN
        SELECT c.id, c.description, c.anchor_page, c.anchor_passage
          FROM maintenance_case c
          JOIN published_version pv ON pv.id = c.published_version_id
         WHERE c.organization_id = src.organization_id
           AND c.document_id = src.document_id
           AND c.review_department_id = src.review_department_id
           AND pv.classification = src.pv_classification
           AND c.id <> src.id
           AND c.reporter_status IN ('Submitted', 'In Progress')
           AND maintenance_version_reader_mode(c.published_version_id) = src_mode
           AND NOT EXISTS (
               SELECT 1 FROM case_link l
                WHERE l.organization_id = src.organization_id
                  AND l.left_case_id = LEAST(src.id::text, c.id::text)::uuid
                  AND l.right_case_id = GREATEST(src.id::text, c.id::text)::uuid
           )
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT 50
    LOOP
        SELECT COALESCE(array_agg(DISTINCT w), ARRAY[]::text[]) INTO cand_tokens
          FROM regexp_split_to_table(lower(COALESCE(cand.description, '') || ' ' || COALESCE(cand.anchor_passage, '')), '[^[:alnum:]]+') w
         WHERE length(w) >= 3;

        SELECT count(*)::integer INTO overlap_count
          FROM unnest(src_tokens) t WHERE t = ANY(cand_tokens);
        union_count := cardinality(src_tokens) + cardinality(cand_tokens) - overlap_count;
        jaccard := CASE WHEN union_count > 0 THEN overlap_count::real / union_count::real ELSE 0 END;

        fts_rank := COALESCE(ts_rank_cd(
            to_tsvector('simple', COALESCE(cand.description, '') || ' ' || COALESCE(cand.anchor_passage, '')),
            plainto_tsquery('simple', COALESCE(src.description, ''))
        ), 0);
        fts_rank := fts_rank / (1.0 + fts_rank);

        anchor_bonus := 0;
        IF src.anchor_page IS NOT NULL AND cand.anchor_page IS NOT NULL AND src.anchor_page = cand.anchor_page THEN
            anchor_bonus := anchor_bonus + 0.25;
        END IF;
        IF src.anchor_passage IS NOT NULL AND cand.anchor_passage IS NOT NULL
           AND length(btrim(src.anchor_passage)) >= 8
           AND lower(btrim(src.anchor_passage)) = lower(btrim(cand.anchor_passage)) THEN
            anchor_bonus := anchor_bonus + 0.35;
        END IF;

        score := LEAST(1.0, (0.55 * jaccard) + (0.45 * fts_rank) + anchor_bonus);

        IF score >= 0.45 THEN
            v_left := LEAST(src.id::text, cand.id::text)::uuid;
            v_right := GREATEST(src.id::text, cand.id::text)::uuid;
            INSERT INTO case_link (
                organization_id, left_case_id, right_case_id,
                link_origin, state, similarity_score
            ) VALUES (
                src.organization_id, v_left, v_right,
                'SYSTEM_SUGGESTED', 'ACTIVE', ROUND(score::numeric, 3)::real
            ) ON CONFLICT DO NOTHING;
        END IF;
    END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION arden.maintenance_auto_link_similar_cases(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.maintenance_auto_link_similar_cases(uuid) TO arden_runtime;

-- 7. RLS hardening across maintenance_case, case_event, case_analysis, and case_link.
ALTER POLICY maintenance_case_insert ON maintenance_case WITH CHECK (
    organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
    AND maintenance_actor_membership(organization_id) IS NOT NULL
    AND ((origin = 'READER_REPORT' AND (reporter_id = maintenance_actor_membership(organization_id)
            OR maintenance_actor_is_admin(organization_id)))
      OR (origin = 'REVIEWER_INTAKE' AND maintenance_actor_can_review_version(published_version_id))));

ALTER POLICY maintenance_case_update ON maintenance_case
    USING (
        organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND maintenance_actor_membership(organization_id) IS NOT NULL
        AND maintenance_actor_membership(organization_id) IS DISTINCT FROM reporter_id
        AND (
            (maintenance_actor_is_admin(organization_id)
             AND (maintenance_actor_membership(organization_id) IS DISTINCT FROM author_id
                  OR iam_membership_has_permission(maintenance_actor_membership(organization_id), organization_id, 'ROOT')))
            OR (
                maintenance_actor_can_review_version(published_version_id)
                AND (assignee_id IS NULL OR assignee_id = maintenance_actor_membership(organization_id))
            )
        )
    )
    WITH CHECK (
        organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND maintenance_actor_membership(organization_id) IS DISTINCT FROM reporter_id
        AND (
            (maintenance_actor_is_admin(organization_id)
             AND (maintenance_actor_membership(organization_id) IS DISTINCT FROM author_id
                  OR iam_membership_has_permission(maintenance_actor_membership(organization_id), organization_id, 'ROOT')))
            OR (
                maintenance_actor_can_review_version(published_version_id)
                AND assignee_id = maintenance_actor_membership(organization_id)
            )
        )
    );

ALTER POLICY maintenance_event_read ON case_event
    USING (EXISTS (
        SELECT 1 FROM maintenance_case c
         WHERE c.id = case_event.case_id
           AND c.organization_id = case_event.organization_id
           AND maintenance_case_visible(c.organization_id, c.reporter_id, c.assignee_id,
                c.author_id, c.published_version_id)
           AND (
               case_event.visibility = 'PUBLIC'
               OR (
                   maintenance_actor_membership(c.organization_id) IS DISTINCT FROM c.reporter_id
                   AND (
                       (maintenance_actor_is_admin(c.organization_id)
                        AND (maintenance_actor_membership(c.organization_id) IS DISTINCT FROM c.author_id
                             OR iam_membership_has_permission(maintenance_actor_membership(c.organization_id), c.organization_id, 'ROOT')))
                       OR (c.assignee_id = maintenance_actor_membership(c.organization_id)
                           AND maintenance_actor_can_review_version(c.published_version_id))
                   )
               )
           )
    ));

ALTER POLICY maintenance_event_insert ON case_event
    WITH CHECK (EXISTS (
        SELECT 1 FROM maintenance_case c
         WHERE c.id = case_event.case_id
           AND c.organization_id = case_event.organization_id
           AND maintenance_case_visible(c.organization_id, c.reporter_id, c.assignee_id,
                c.author_id, c.published_version_id)
           AND (
               (case_event.visibility = 'PUBLIC' AND (
                   c.reporter_id = maintenance_actor_membership(c.organization_id)
                   OR (maintenance_actor_is_admin(c.organization_id)
                       AND (maintenance_actor_membership(c.organization_id) IS DISTINCT FROM c.author_id
                            OR iam_membership_has_permission(maintenance_actor_membership(c.organization_id), c.organization_id, 'ROOT')))
                   OR (c.assignee_id = maintenance_actor_membership(c.organization_id)
                       AND maintenance_actor_can_review_version(c.published_version_id))
                   OR (case_event.event_type = 'SUBMITTED' AND c.origin = 'REVIEWER_INTAKE'
                       AND maintenance_actor_can_review_version(c.published_version_id))
               ))
               OR (case_event.visibility = 'REVIEWER'
                   AND maintenance_actor_membership(c.organization_id) IS DISTINCT FROM c.reporter_id
                   AND (
                       (maintenance_actor_is_admin(c.organization_id)
                        AND (maintenance_actor_membership(c.organization_id) IS DISTINCT FROM c.author_id
                             OR iam_membership_has_permission(maintenance_actor_membership(c.organization_id), c.organization_id, 'ROOT')))
                       OR (c.assignee_id = maintenance_actor_membership(c.organization_id)
                           AND maintenance_actor_can_review_version(c.published_version_id))
                       OR (case_event.event_type = 'LINK_UPDATED'
                           AND maintenance_actor_can_review_version(c.published_version_id))
                   )
               )
           )
    ));

ALTER POLICY maintenance_analysis_assignee ON case_analysis
    USING (EXISTS (
        SELECT 1 FROM maintenance_case c
         WHERE c.id = case_analysis.case_id
           AND c.organization_id = case_analysis.organization_id
           AND c.assignee_id = maintenance_actor_membership(c.organization_id)
           AND maintenance_actor_can_review_version(c.published_version_id)))
    WITH CHECK (EXISTS (
        SELECT 1 FROM maintenance_case c
         WHERE c.id = case_analysis.case_id
           AND c.organization_id = case_analysis.organization_id
           AND c.assignee_id = maintenance_actor_membership(c.organization_id)
           AND maintenance_actor_can_review_version(c.published_version_id)));

ALTER POLICY maintenance_case_link_tenant ON case_link
    USING (
        organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND maintenance_actor_membership(organization_id) IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM maintenance_case lc
             WHERE lc.id = case_link.left_case_id AND lc.organization_id = case_link.organization_id
               AND maintenance_actor_membership(lc.organization_id) IS DISTINCT FROM lc.reporter_id
               AND (maintenance_actor_can_review_version(lc.published_version_id)
                    OR (maintenance_actor_is_admin(lc.organization_id)
                        AND maintenance_actor_membership(lc.organization_id) IS DISTINCT FROM lc.author_id)))
        AND EXISTS (
            SELECT 1 FROM maintenance_case rc
             WHERE rc.id = case_link.right_case_id AND rc.organization_id = case_link.organization_id
               AND maintenance_actor_membership(rc.organization_id) IS DISTINCT FROM rc.reporter_id
               AND (maintenance_actor_can_review_version(rc.published_version_id)
                    OR (maintenance_actor_is_admin(rc.organization_id)
                        AND maintenance_actor_membership(rc.organization_id) IS DISTINCT FROM rc.author_id)))
    )
    WITH CHECK (
        organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND maintenance_actor_membership(organization_id) IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM maintenance_case lc
             WHERE lc.id = case_link.left_case_id AND lc.organization_id = case_link.organization_id
               AND maintenance_actor_membership(lc.organization_id) IS DISTINCT FROM lc.reporter_id
               AND (maintenance_actor_can_review_version(lc.published_version_id)
                    OR (maintenance_actor_is_admin(lc.organization_id)
                        AND maintenance_actor_membership(lc.organization_id) IS DISTINCT FROM lc.author_id)))
        AND EXISTS (
            SELECT 1 FROM maintenance_case rc
             WHERE rc.id = case_link.right_case_id AND rc.organization_id = case_link.organization_id
               AND maintenance_actor_membership(rc.organization_id) IS DISTINCT FROM rc.reporter_id
               AND (maintenance_actor_can_review_version(rc.published_version_id)
                    OR (maintenance_actor_is_admin(rc.organization_id)
                        AND maintenance_actor_membership(rc.organization_id) IS DISTINCT FROM rc.author_id)))
    );
