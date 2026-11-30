SET search_path TO arden, public;

-- Decision 0041 review follow-up for migration 0099 (PR #142), which is already
-- published on the branch history; this migration corrects it forward.

-- 1. Review authority is checked for every decision. 0099 checked it only for
-- snapshot decisions, so a pending submission without a working version could be
-- decided by an IAM admin without a grant (the insert policy admits admin mode).
CREATE OR REPLACE FUNCTION arden.validate_review_decision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE submission_row record; reviewer_org uuid; is_org_admin boolean; is_root boolean; author_window record; author_decides boolean;
BEGIN
    SELECT s.submitted_by_id AS submitted_by_membership_id, s.organization_id, s.working_version_id AS shared_draft_version_id,
           s.content_hash, s.owner_department_id AS responsible_department_id, s.classification,
           s.target_scope AS target_scope_type, s.review_rule
      INTO STRICT submission_row FROM review_submission s WHERE s.id = NEW.review_submission_id;
    SELECT organization_id INTO STRICT reviewer_org FROM membership
     WHERE id = NEW.reviewer_id;
    is_org_admin := org_admin_marker_held(governance_actor_membership(reviewer_org), reviewer_org);
    is_root := iam_membership_has_permission(governance_actor_membership(reviewer_org), reviewer_org, 'ROOT');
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
    -- Authority applies to every decision, with or without a snapshot (0041): Root, the renewal author in their
    -- window, or a matching reviewer grant. IAM admin status alone is not authority.
    IF NOT is_root AND NOT author_decides AND NOT actor_has_review_scope(submission_row.organization_id,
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

-- 2. Only effective role assignments count as held IAM permissions.
CREATE OR REPLACE FUNCTION arden_system.list_iam_admins(p_admin_id uuid, p_organization_id uuid)
RETURNS TABLE (membership_id uuid, full_name text, email text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM arden_system.administrator sa WHERE sa.id = p_admin_id AND sa.status = 'ACTIVE') THEN
        RAISE EXCEPTION 'Root access needs an active administrator' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT m.id, a.full_name, a.email,
           ARRAY(SELECT r.code FROM arden.role_assignment ra JOIN arden.role r ON r.id = ra.role_id
                  WHERE ra.membership_id = m.id AND ra.status = 'ACTIVE' AND r.is_system AND r.organization_id IS NULL
                    AND ra.valid_from <= now() AND (ra.valid_until IS NULL OR ra.valid_until > now())
                    AND r.code LIKE 'IAM\_%' ORDER BY r.code)
      FROM arden.membership m JOIN arden.account a ON a.id = m.account_id
     WHERE m.organization_id = p_organization_id AND m.status = 'ACTIVE'
       AND org_admin_marker_held(m.id, p_organization_id)
       AND NOT iam_membership_has_permission(m.id, p_organization_id, 'ROOT')
     ORDER BY a.full_name, m.id;
END;
$$;

CREATE OR REPLACE FUNCTION arden_system.set_iam_admin_permissions(p_admin_id uuid, p_organization_id uuid,
    p_membership_id uuid, p_permissions text[], p_request_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    root_membership uuid;
    v_scope_id uuid;
    wanted text[];
BEGIN
    IF EXISTS (SELECT 1 FROM unnest(p_permissions) code WHERE code NOT IN ('IAM_MEMBERS', 'IAM_DEPARTMENTS',
        'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')) THEN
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
