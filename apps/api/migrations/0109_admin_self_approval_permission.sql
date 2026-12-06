SET search_path TO arden, public;

-- Decision 0043 (supersedes 0041 B1 and 0033 self-approval):
--   * Root decides its own submissions.
--   * An IAM admin decides their own submissions, without a reviewer grant, only while Root has enabled the
--     new Self-approval permission (IAM_SELF_APPROVAL). It is off for every existing and new IAM admin.
--   * Nobody else decides their own submission, including a reviewer whose grant matches.
-- publication_change_target_state also answers such a self-decider on their own change request.
-- No table is added: the permission is one more system role with exactly one permission (0096 pattern).
-- Operator-class: apply as the trusted superuser like 0108. Replaced routines keep their owners and grants;
-- no SECURITY DEFINER owner changes and no new definer routine.

INSERT INTO permission (code, resource_type, action, description) VALUES
    ('ORG_SELF_APPROVE_SUBMISSIONS', 'ORGANIZATION', 'SELF_APPROVE_SUBMISSIONS',
     'Decide one''s own submissions without a reviewer grant')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role (organization_id, code, name, description, is_system) VALUES
    (NULL, 'IAM_SELF_APPROVAL', 'IAM: Self-approval', 'Decide one''s own submissions without a reviewer grant', true)
ON CONFLICT (code) WHERE organization_id IS NULL DO NOTHING;

INSERT INTO role_permission (role_id, permission_id)
SELECT r.id, p.id
  FROM role r JOIN permission p ON p.code = 'ORG_SELF_APPROVE_SUBMISSIONS'
 WHERE r.code = 'IAM_SELF_APPROVAL' AND r.organization_id IS NULL AND r.is_system
ON CONFLICT DO NOTHING;

-- The 0100 body of validate_review_decision with the 0043 self-decision rule in place of 0041 B1.
CREATE OR REPLACE FUNCTION arden.validate_review_decision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE submission_row record; reviewer_org uuid; actor_membership uuid; is_root boolean; own_submission boolean;
    self_approver boolean; author_window record; author_decides boolean;
BEGIN
    SELECT s.submitted_by_id AS submitted_by_membership_id, s.organization_id, s.working_version_id AS shared_draft_version_id,
           s.content_hash, s.owner_department_id AS responsible_department_id, s.classification,
           s.target_scope AS target_scope_type, s.review_rule
      INTO STRICT submission_row FROM review_submission s WHERE s.id = NEW.review_submission_id;
    SELECT organization_id INTO STRICT reviewer_org FROM membership
     WHERE id = NEW.reviewer_id;
    IF reviewer_org IS DISTINCT FROM submission_row.organization_id THEN
        RAISE EXCEPTION 'Reviewer authority does not cover this submission' USING ERRCODE = '23514';
    END IF;
    actor_membership := governance_actor_membership(reviewer_org);
    is_root := iam_membership_has_permission(actor_membership, reviewer_org, 'ROOT');
    own_submission := NEW.reviewer_id = submission_row.submitted_by_membership_id;
    -- Self-approval counts only for an IAM admin (ORG_ADMIN marker) or Root.
    self_approver := is_root OR (org_admin_marker_held(actor_membership, reviewer_org)
        AND iam_membership_has_permission(actor_membership, reviewer_org, 'IAM_SELF_APPROVAL'));
    IF own_submission AND NOT self_approver THEN
        RAISE EXCEPTION 'A member cannot decide their own submission' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO author_window FROM renewal_author_window(NEW.review_submission_id);
    author_decides := FOUND AND author_window.author_active
        AND author_window.author_membership_id = NEW.reviewer_id;
    IF FOUND AND author_window.author_active AND NOT author_decides AND now() < author_window.window_until THEN
        RAISE EXCEPTION 'The author decides this renewal first' USING ERRCODE = 'AR032';
    END IF;
    -- Authority applies to every decision, with or without a snapshot: Root, the renewal author in their window,
    -- a self-approver on their own submission, or a matching reviewer grant. IAM admin status alone is not authority.
    IF NOT is_root AND NOT author_decides AND NOT (own_submission AND self_approver)
        AND NOT actor_has_review_scope(submission_row.organization_id,
        submission_row.responsible_department_id, submission_row.classification,
        submission_row.target_scope_type, submission_row.review_rule) THEN
        RAISE EXCEPTION 'Review authority does not cover this submission' USING ERRCODE = '23514';
    END IF;
    IF submission_row.shared_draft_version_id IS NOT NULL THEN
        IF NOT NEW.is_snapshot_review
            OR NEW.working_version_id IS DISTINCT FROM submission_row.shared_draft_version_id
            OR NEW.content_hash IS DISTINCT FROM submission_row.content_hash THEN
            RAISE EXCEPTION 'Review decision does not match a live authorized snapshot' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

-- The 0092 body of publication_change_target_state, which also answers the submitter of a change request who may
-- decide it themselves (0043), so their own withdrawal, reader change or renewal is not reported as PUBLICATION_CHANGED.
CREATE OR REPLACE FUNCTION arden.publication_change_target_state(p_submission_id uuid)
 RETURNS TABLE(target_is_current boolean, newer_version_preparing boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
    request review_submission%ROWTYPE;
BEGIN
    IF actor IS NULL THEN RETURN; END IF;
    SELECT s.id AS submission_id,
           s.private_version_id AS draft_version_id,
           s.submitted_by_id AS submitted_by_membership_id,
           s.target_scope AS target_scope_type,
           s.target_department_id,
           s.status,
           s.submitted_at,
           s.organization_id,
           s.working_version_id AS shared_draft_version_id,
           s.document_id AS shared_draft_id,
           s.snapshot_version_no,
           s.owner_department_id AS responsible_department_id,
           s.title,
           s.classification,
           s.policy_version,
           s.file_uri AS content_uri,
           s.mime_type,
           s.content_hash,
           s.submit_request_id,
           s.publication_state,
           s.review_rule,
           s.proposed_reader_policy_id AS proposed_selection_id,
           s.approved_reader_policy_id AS approved_selection_id,
           s.keywords,
           s.change_description,
           s.document_code,
           s.metadata AS management,
           s.request_type,
           s.request_reason,
           s.target_published_version_id,
           s.publication_failure_code,
           s.withdrawn_by_role AS withdrawn_by,
           s.withdrawal_reason AS withdrawn_reason,
           s.withdrawn_at,
           s.renewal_valid_until AS renewal_expiration_date,
           s.on_behalf_of_author,
           s.author_response_deadline AS author_decides_until INTO request FROM review_submission s
     WHERE s.id = p_submission_id AND s.organization_id = org AND s.request_type <> 'CONTENT';
    IF NOT FOUND THEN RETURN; END IF;
    IF NOT (governance_is_org_admin(actor, org)
        -- 0043: the submitter may decide their own request as Root or as an IAM admin with Self-approval.
        OR (request.submitted_by_id = actor AND (iam_membership_has_permission(actor, org, 'ROOT')
            OR (org_admin_marker_held(actor, org) AND iam_membership_has_permission(actor, org, 'IAM_SELF_APPROVAL'))))
        OR actor_has_review_scope(request.organization_id, request.owner_department_id,
               request.classification, request.target_scope, request.review_rule)
        OR EXISTS (SELECT 1 FROM company_document d WHERE d.id = request.document_id
                     AND d.author_id = actor)) THEN
        RETURN;
    END IF;
    RETURN QUERY SELECT
        EXISTS (SELECT 1 FROM current_publication cp WHERE cp.document_id = request.document_id
                  AND cp.organization_id = org AND cp.published_version_id = request.target_published_version_id),
        EXISTS (SELECT 1 FROM review_submission c WHERE c.document_id = request.document_id
                  AND c.status = 'APPROVED' AND c.publication_state = 'PREPARING');
END;
$function$;

-- The 0100 body of set_iam_admin_permissions, accepting the Self-approval role code.
CREATE OR REPLACE FUNCTION arden_system.set_iam_admin_permissions(p_admin_id uuid, p_organization_id uuid,
    p_membership_id uuid, p_permissions text[], p_request_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    root_membership uuid;
    v_scope_id uuid;
    wanted text[];
BEGIN
    IF EXISTS (SELECT 1 FROM unnest(p_permissions) code WHERE code NOT IN ('IAM_MEMBERS', 'IAM_DEPARTMENTS',
        'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING', 'IAM_SELF_APPROVAL')) THEN
        RAISE EXCEPTION 'Unknown IAM permission' USING ERRCODE = '22023';
    END IF;
    root_membership := arden_system.provision_root_membership(p_admin_id, p_organization_id);
    IF p_membership_id = root_membership OR NOT EXISTS (SELECT 1 FROM arden.membership m
        JOIN arden.account a ON a.id = m.account_id AND a.status = 'ACTIVE'
        WHERE m.id = p_membership_id AND m.organization_id = p_organization_id AND m.status = 'ACTIVE') THEN
        RETURN false;
    END IF;
    SELECT id INTO STRICT v_scope_id FROM arden.access_scope
     WHERE organization_id = p_organization_id AND scope = 'ORGANIZATION' AND department_id IS NULL AND status = 'ACTIVE'
     ORDER BY created_at LIMIT 1;
    wanted := CASE WHEN cardinality(p_permissions) = 0 THEN ARRAY[]::text[]
                   ELSE ARRAY(SELECT DISTINCT unnest(p_permissions)) || ARRAY['ORG_ADMIN'] END;
    -- An assignment outside its validity window grants nothing even while marked ACTIVE: retire it so the wanted
    -- roles are granted afresh rather than reported as already held.
    UPDATE arden.role_assignment ra SET status = 'REVOKED'
      FROM arden.role r
     WHERE r.id = ra.role_id AND ra.membership_id = p_membership_id AND ra.status = 'ACTIVE'
       AND r.is_system AND r.organization_id IS NULL
       AND (r.code = 'ORG_ADMIN' OR r.code LIKE 'IAM\_%')
       AND (NOT r.code = ANY (wanted) OR ra.valid_from > now() OR (ra.valid_until IS NOT NULL AND ra.valid_until <= now()));
    INSERT INTO arden.role_assignment (membership_id, role_id, access_scope_id)
    SELECT p_membership_id, r.id, v_scope_id FROM arden.role r
     WHERE r.organization_id IS NULL AND r.is_system AND r.status = 'ACTIVE' AND r.code = ANY (wanted)
       AND NOT EXISTS (SELECT 1 FROM arden.role_assignment existing
                        WHERE existing.membership_id = p_membership_id AND existing.role_id = r.id
                          AND existing.access_scope_id = v_scope_id AND existing.status = 'ACTIVE');
    INSERT INTO arden.audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (p_organization_id, root_membership, 'IAM_ADMIN_PERMISSIONS_SET', 'SUCCESS',
            jsonb_build_object('membershipId', p_membership_id, 'permissions', to_jsonb(p_permissions),
                               'requestId', p_request_id));
    RETURN true;
END;
$$;

-- The 0108 Root workspace summary counts Root's own pending submissions too, because Root now decides them.
CREATE OR REPLACE FUNCTION arden_system.list_root_organizations(p_admin_id uuid)
RETURNS TABLE (organization_id uuid, name text, status text, created_at timestamptz,
               member_count integer, department_count integer, pending_review_count integer,
               unread_notice_count integer, iam_admin_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM arden_system.administrator a WHERE a.id = p_admin_id AND a.status = 'ACTIVE') THEN
        RAISE EXCEPTION 'Root access needs an active administrator' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT o.id, o.name, o.status, o.created_at,
           (SELECT count(*)::integer FROM arden.membership m
             WHERE m.organization_id = o.id AND m.status = 'ACTIVE'
               AND NOT iam_membership_has_permission(m.id, o.id, 'ROOT')),
           (SELECT count(*)::integer FROM arden.department d
             WHERE d.organization_id = o.id AND d.status = 'ACTIVE'),
           (SELECT count(*)::integer FROM arden.review_submission s
             WHERE s.organization_id = o.id AND s.status = 'PENDING_REVIEW'),
           (SELECT count(*)::integer FROM arden.notification n
             WHERE n.organization_id = o.id AND n.read_at IS NULL
               AND iam_membership_has_permission(n.recipient_id, o.id, 'ROOT')),
           (SELECT count(*)::integer FROM arden.membership m
             WHERE m.organization_id = o.id AND m.status = 'ACTIVE'
               AND org_admin_marker_held(m.id, o.id)
               AND NOT iam_membership_has_permission(m.id, o.id, 'ROOT'))
      FROM arden.organization o
     ORDER BY o.name, o.id;
END;
$$;
