SET search_path TO arden, public;

-- Decision 0041 slice D: one Root per installation. Root keeps the isolated
-- arden_system sign-in and acts in an organization through a hidden membership
-- of a linked arden.account (same id as its administrator row) that holds the
-- ROOT system role together with ORG_ADMIN and all five IAM roles.
INSERT INTO role (organization_id, code, name, description, is_system)
VALUES (NULL, 'ROOT', 'Root', 'Installation Root: reads every publication and reviews without a grant', true)
ON CONFLICT (code) WHERE organization_id IS NULL DO NOTHING;

-- Only the isolated System Admin connection (arden_system_auth), after it has
-- verified a live Root session, provisions Root access. The runtime role cannot
-- call this, so no member can make themselves Root.
CREATE FUNCTION arden_system.provision_root_membership(p_admin_id uuid, p_organization_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    admin_row record;
    v_membership_id uuid;
    v_scope_id uuid;
BEGIN
    SELECT id, full_name INTO admin_row FROM arden_system.administrator
     WHERE id = p_admin_id AND status = 'ACTIVE';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Root access needs an active administrator' USING ERRCODE = '42501';
    END IF;
    INSERT INTO arden.account (id, email, full_name)
    VALUES (admin_row.id, 'root+' || admin_row.id || '@root.arden.invalid', admin_row.full_name)
    ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, status = 'ACTIVE', updated_at = now();
    IF p_organization_id IS NULL THEN
        RETURN NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM arden.organization WHERE id = p_organization_id AND status = 'ACTIVE') THEN
        RAISE EXCEPTION 'Organization is not available' USING ERRCODE = '42704';
    END IF;
    INSERT INTO arden.membership (organization_id, account_id, status)
    VALUES (p_organization_id, admin_row.id, 'ACTIVE')
    ON CONFLICT DO NOTHING;
    SELECT id INTO STRICT v_membership_id FROM arden.membership
     WHERE organization_id = p_organization_id AND account_id = admin_row.id;
    UPDATE arden.membership SET status = 'ACTIVE' WHERE id = v_membership_id AND status <> 'ACTIVE';
    SELECT id INTO v_scope_id FROM arden.access_scope
     WHERE organization_id = p_organization_id AND scope = 'ORGANIZATION' AND department_id IS NULL AND status = 'ACTIVE'
     ORDER BY created_at LIMIT 1;
    IF v_scope_id IS NULL THEN
        INSERT INTO arden.access_scope (organization_id, scope) VALUES (p_organization_id, 'ORGANIZATION')
        RETURNING id INTO v_scope_id;
    END IF;
    INSERT INTO arden.role_assignment (membership_id, role_id, access_scope_id)
    SELECT v_membership_id, r.id, v_scope_id FROM arden.role r
     WHERE r.organization_id IS NULL AND r.is_system AND r.status = 'ACTIVE'
       AND r.code IN ('ROOT', 'ORG_ADMIN', 'IAM_MEMBERS', 'IAM_DEPARTMENTS', 'IAM_REVIEWER_GRANTS',
                      'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')
       AND NOT EXISTS (SELECT 1 FROM arden.role_assignment existing
                        WHERE existing.membership_id = v_membership_id AND existing.role_id = r.id
                          AND existing.access_scope_id = v_scope_id AND existing.status = 'ACTIVE');
    RETURN v_membership_id;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.provision_root_membership(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.provision_root_membership(uuid, uuid) TO arden_system_auth;

-- Root reads every publication of an organization it acts in (0041 F06-AC10).
-- Private items, unsubmitted drafts and direct shares use other policies and
-- stay owner-private.
CREATE OR REPLACE FUNCTION arden.actor_in_reader_selection(p_selection_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM reader_policy rs
          JOIN membership om
            ON om.organization_id = rs.organization_id AND om.status = 'ACTIVE'
           AND om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
          JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
          JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
         WHERE rs.id = p_selection_id
           AND rs.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND (iam_membership_has_permission(om.id, om.organization_id, 'ROOT')
             OR rs.mode = 'ORGANIZATION'
             OR (rs.mode = 'DEPARTMENT' AND EXISTS (
                 SELECT 1 FROM department_membership dm
                   JOIN department d ON d.id = dm.department_id
                                    AND d.organization_id = rs.organization_id AND d.status = 'ACTIVE'
                  WHERE dm.membership_id = om.id AND dm.department_id = rs.department_id
                    AND dm.status = 'ACTIVE'))
             OR (rs.mode = 'SELECTED_MEMBERS' AND EXISTS (
                 SELECT 1 FROM policy_reader sr
                  WHERE sr.reader_policy_id = rs.id AND sr.membership_id = om.id))));
$function$;

-- Only Root decides without a reviewer grant; IAM admins need a matching grant
-- (0041). B1 still uses the ORG_ADMIN marker, which Root's membership holds too.
-- The 0098 body of validate_review_decision with that change.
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
    IF submission_row.shared_draft_version_id IS NOT NULL THEN
        IF NOT NEW.is_snapshot_review
            OR NEW.working_version_id IS DISTINCT FROM submission_row.shared_draft_version_id
            OR NEW.content_hash IS DISTINCT FROM submission_row.content_hash
            OR (NOT is_root AND NOT author_decides AND NOT actor_has_review_scope(submission_row.organization_id,
                submission_row.responsible_department_id, submission_row.classification,
                submission_row.target_scope_type, submission_row.review_rule)) THEN
            RAISE EXCEPTION 'Review decision does not match a live authorized snapshot' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

-- Root's installation-wide view: every organization, for the organization picker.
CREATE FUNCTION arden_system.list_root_organizations(p_admin_id uuid)
RETURNS TABLE (organization_id uuid, name text, status text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM arden_system.administrator a WHERE a.id = p_admin_id AND a.status = 'ACTIVE') THEN
        RAISE EXCEPTION 'Root access needs an active administrator' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY SELECT o.id, o.name, o.status, o.created_at FROM arden.organization o ORDER BY o.name, o.id;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.list_root_organizations(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.list_root_organizations(uuid) TO arden_system_auth;

-- IAM admins of an organization (ORG_ADMIN holders other than Root) with their permissions.
CREATE FUNCTION arden_system.list_iam_admins(p_admin_id uuid, p_organization_id uuid)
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
                    AND r.code LIKE 'IAM\_%' ORDER BY r.code)
      FROM arden.membership m JOIN arden.account a ON a.id = m.account_id
     WHERE m.organization_id = p_organization_id AND m.status = 'ACTIVE'
       AND org_admin_marker_held(m.id, p_organization_id)
       AND NOT iam_membership_has_permission(m.id, p_organization_id, 'ROOT')
     ORDER BY a.full_name, m.id;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.list_iam_admins(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.list_iam_admins(uuid, uuid) TO arden_system_auth;

-- Root makes a member an IAM admin with exactly `p_permissions`, changes them, or
-- (empty array) removes IAM admin status. Audited as Root in the organization.
CREATE FUNCTION arden_system.set_iam_admin_permissions(p_admin_id uuid, p_organization_id uuid,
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
    UPDATE arden.role_assignment ra SET status = 'REVOKED'
      FROM arden.role r
     WHERE r.id = ra.role_id AND ra.membership_id = p_membership_id AND ra.status = 'ACTIVE'
       AND r.is_system AND r.organization_id IS NULL
       AND (r.code = 'ORG_ADMIN' OR r.code LIKE 'IAM\_%') AND NOT r.code = ANY (wanted);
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
REVOKE ALL ON FUNCTION arden_system.set_iam_admin_permissions(uuid, uuid, uuid, text[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.set_iam_admin_permissions(uuid, uuid, uuid, text[], text) TO arden_system_auth;

-- One audit row per Root request made through the Root route group (0041:
-- every Root action is audited), without request bodies.
CREATE FUNCTION arden_system.record_root_action(p_admin_id uuid, p_organization_id uuid, p_method text,
    p_route text, p_status integer, p_request_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE root_membership uuid;
BEGIN
    root_membership := arden_system.provision_root_membership(p_admin_id, p_organization_id);
    INSERT INTO arden.audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (p_organization_id, root_membership, 'ROOT_ACTION',
            CASE WHEN p_status < 400 THEN 'SUCCESS' WHEN p_status IN (401, 403, 404) THEN 'DENIED' ELSE 'FAILURE' END,
            jsonb_build_object('method', left(p_method, 10), 'route', left(p_route, 300), 'status', p_status,
                               'requestId', left(p_request_id, 200)));
END;
$$;
REVOKE ALL ON FUNCTION arden_system.record_root_action(uuid, uuid, text, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.record_root_action(uuid, uuid, text, text, integer, text) TO arden_system_auth;
