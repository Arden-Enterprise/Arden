SET search_path TO arden, public;

-- Decision 0041 review follow-up for migrations 0096 and 0097 (PR #138).
-- Those migrations are already published on the branch history and stay
-- unchanged; this migration corrects them forward.

-- 1. Whether a membership holds the ORG_ADMIN marker, whatever its IAM
-- permissions (the 0092 body of governance_is_org_admin). B1 (no administrator
-- decides their own submission) and the admins' review authority use the
-- marker: 0097 made governance_is_org_admin also require Document governance,
-- which let an admin without it, but with a matching reviewer grant, decide
-- their own submission in PostgreSQL.
CREATE FUNCTION arden.org_admin_marker_held(p_membership_id uuid, p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_membership_id IS NOT NULL AND EXISTS (SELECT 1 FROM role_assignment ra
      JOIN role r ON r.id = ra.role_id AND r.code = 'ORG_ADMIN' AND r.is_system AND r.status = 'ACTIVE'
      JOIN access_scope scope ON scope.id = ra.access_scope_id
       AND scope.organization_id = p_organization_id AND scope.scope = 'ORGANIZATION' AND scope.status = 'ACTIVE'
     WHERE ra.membership_id = p_membership_id AND ra.status = 'ACTIVE'
       AND ra.valid_from <= now() AND (ra.valid_until IS NULL OR ra.valid_until > now()))
$function$;
REVOKE ALL ON FUNCTION arden.org_admin_marker_held(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION arden.governance_is_org_admin(p_membership_id uuid, p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT org_admin_marker_held(p_membership_id, p_organization_id)
      AND iam_membership_has_permission(p_membership_id, p_organization_id, 'IAM_DOCUMENT_GOVERNANCE')
$function$;

-- The 0095 body of validate_review_decision, with the marker-only predicate.
CREATE OR REPLACE FUNCTION arden.validate_review_decision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE submission_row record; reviewer_org uuid; is_org_admin boolean; author_window record; author_decides boolean;
BEGIN
    SELECT s.submitted_by_id AS submitted_by_membership_id, s.organization_id, s.working_version_id AS shared_draft_version_id,
           s.content_hash, s.owner_department_id AS responsible_department_id, s.classification,
           s.target_scope AS target_scope_type, s.review_rule
      INTO STRICT submission_row FROM review_submission s WHERE s.id = NEW.review_submission_id;
    SELECT organization_id INTO STRICT reviewer_org FROM membership
     WHERE id = NEW.reviewer_id;
    is_org_admin := org_admin_marker_held(governance_actor_membership(reviewer_org), reviewer_org);
    IF reviewer_org IS DISTINCT FROM submission_row.organization_id THEN
        RAISE EXCEPTION 'Reviewer authority does not cover this submission' USING ERRCODE = '23514';
    END IF;
    IF is_org_admin AND NEW.reviewer_id = submission_row.submitted_by_membership_id THEN
        RAISE EXCEPTION 'An administrator cannot decide their own submission' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO author_window FROM renewal_author_window(NEW.review_submission_id);
    author_decides := FOUND AND author_window.author_active
        AND author_window.author_membership_id = NEW.reviewer_id;
    IF FOUND AND author_window.author_active AND NOT author_decides AND now() < author_window.window_until THEN
        RAISE EXCEPTION 'The author decides this renewal first' USING ERRCODE = 'AR032';
    END IF;
    IF submission_row.shared_draft_version_id IS NOT NULL THEN
        IF NOT NEW.is_snapshot_review
            OR NEW.working_version_id IS DISTINCT FROM submission_row.shared_draft_version_id
            OR NEW.content_hash IS DISTINCT FROM submission_row.content_hash
            OR (NOT is_org_admin AND NOT author_decides AND NOT actor_has_review_scope(submission_row.organization_id,
                submission_row.responsible_department_id, submission_row.classification,
                submission_row.target_scope_type, submission_row.review_rule)) THEN
            RAISE EXCEPTION 'Review decision does not match a live authorized snapshot' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

-- 2. The organization creator may receive ORG_ADMIN and the IAM roles only in
-- the transaction that creates the organization. Afterwards nobody assigns these
-- system roles through these policies (Root manages them from slice D), so a
-- creator cannot grant a permission they no longer hold.
ALTER POLICY role_assignment_admin_insert ON role_assignment
    WITH CHECK (
        EXISTS (SELECT 1 FROM membership om
                 WHERE om.id = role_assignment.membership_id
                   AND om.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM access_scope s
                     WHERE s.id = role_assignment.access_scope_id
                       AND s.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM role r
                     WHERE r.id = role_assignment.role_id
                       AND (r.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                            OR (r.is_system AND r.code IN ('ORG_ADMIN', 'IAM_MEMBERS', 'IAM_DEPARTMENTS',
                                    'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')
                                AND EXISTS (SELECT 1 FROM organization o
                                             WHERE o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                                               AND o.created_by_account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
                                               AND o.created_at = transaction_timestamp()))))
        AND current_setting('arden.org_admin', true) = 'true');

ALTER POLICY role_assignment_admin_update ON role_assignment
    WITH CHECK (
        EXISTS (SELECT 1 FROM membership om
                 WHERE om.id = role_assignment.membership_id
                   AND om.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM access_scope s
                     WHERE s.id = role_assignment.access_scope_id
                       AND s.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM role r
                     WHERE r.id = role_assignment.role_id
                       AND (r.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                            OR (r.is_system AND r.code IN ('ORG_ADMIN', 'IAM_MEMBERS', 'IAM_DEPARTMENTS',
                                    'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')
                                AND EXISTS (SELECT 1 FROM organization o
                                             WHERE o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                                               AND o.created_by_account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
                                               AND o.created_at = transaction_timestamp()))))
        AND current_setting('arden.org_admin', true) = 'true');
