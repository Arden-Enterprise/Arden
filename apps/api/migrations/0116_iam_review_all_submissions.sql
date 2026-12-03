SET search_path TO arden, public;

-- Decision 0048 (refines 0041 "Decide submissions" for IAM admins):
--   * Review all submissions is a seventh IAM admin permission (IAM_REVIEW_ALL), toggled by Root and off by default.
--   * An IAM admin holding it sees and decides other people's pending submissions of every request type, in every
--     department and organization-wide, without a reviewer grant.
--   * It never covers the admin's own submissions: those still need Self-approval (0043), checked first.
-- actor_has_review_scope is the single database answer to "does this actor review this submission", used by the
-- reviewer read/update/decision policies, validate_review_decision, enforce_flow2_review_outcome,
-- publication_change_target_state and the reviewer helper routines, so extending it covers every review path.
-- No table is added: the permission is one more system role with exactly one permission (0096/0109 pattern).
-- The role_assignment insert/update policies keep their explicit code list, so only Root's reviewed
-- set_iam_admin_permissions routine assigns the role; an IAM admin cannot give it to themselves (0041 B2).
-- Operator-class: apply as the trusted superuser like 0109. Replaced routines keep their owners and grants;
-- no SECURITY DEFINER owner changes and no new definer routine.

INSERT INTO permission (code, resource_type, action, description) VALUES
    ('ORG_REVIEW_ALL_SUBMISSIONS', 'ORGANIZATION', 'REVIEW_ALL_SUBMISSIONS',
     'Decide other members'' submissions in every department without a reviewer grant')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role (organization_id, code, name, description, is_system) VALUES
    (NULL, 'IAM_REVIEW_ALL', 'IAM: Review all submissions',
     'Decide other members'' submissions in every department without a reviewer grant', true)
ON CONFLICT (code) WHERE organization_id IS NULL DO NOTHING;

INSERT INTO role_permission (role_id, permission_id)
SELECT r.id, p.id
  FROM role r JOIN permission p ON p.code = 'ORG_REVIEW_ALL_SUBMISSIONS'
 WHERE r.code = 'IAM_REVIEW_ALL' AND r.organization_id IS NULL AND r.is_system
ON CONFLICT DO NOTHING;

-- The 0092 body of actor_has_review_scope, plus an active IAM admin (ORG_ADMIN marker) holding IAM_REVIEW_ALL in
-- the current organization. Own-submission exclusion stays with the callers, as before.
CREATE OR REPLACE FUNCTION arden.actor_has_review_scope(p_organization_id uuid, p_department_id uuid, p_classification text, p_target_scope text, p_review_rule text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND (EXISTS (
           SELECT 1 FROM reviewer_grant g
             JOIN membership om ON om.id = g.reviewer_id
             JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
             JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
             LEFT JOIN department d ON d.id = g.department_id AND d.organization_id = g.organization_id
            WHERE om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
              AND om.status = 'ACTIVE' AND om.organization_id = p_organization_id
              AND g.organization_id = p_organization_id
              AND g.status = 'ACTIVE' AND g.valid_from <= now()
              AND (g.valid_until IS NULL OR g.valid_until > now())
              AND p_classification = ANY(g.classifications)
              AND (p_classification <> 'RESTRICTED' OR g.level IN ('SPECIALIST', 'SENIOR'))
              AND (
                (g.scope = 'ORGANIZATION' AND (p_target_scope = 'ORGANIZATION' OR p_target_scope IS NULL))
                OR (g.scope = 'DEPARTMENT' AND g.department_id = p_department_id AND d.status = 'ACTIVE'
                    AND (p_target_scope = 'DEPARTMENT' OR p_target_scope IS NULL
                         OR (p_target_scope = 'ORGANIZATION' AND p_review_rule = 'LEGACY'
                             AND g.level IN ('SPECIALIST', 'SENIOR'))))
              )
       ) OR EXISTS (
           -- Decision 0048: an IAM admin with Review all submissions reviews every department without a grant.
           SELECT 1 FROM membership om
             JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
             JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
            WHERE om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
              AND om.status = 'ACTIVE' AND om.organization_id = p_organization_id
              AND org_admin_marker_held(om.id, p_organization_id)
              AND iam_membership_has_permission(om.id, p_organization_id, 'IAM_REVIEW_ALL')
       ));
$function$;

-- The 0109 body of set_iam_admin_permissions, also accepting the Review all submissions role code.
CREATE OR REPLACE FUNCTION arden_system.set_iam_admin_permissions(p_admin_id uuid, p_organization_id uuid,
    p_membership_id uuid, p_permissions text[], p_request_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    root_membership uuid;
    v_scope_id uuid;
    wanted text[];
BEGIN
    IF EXISTS (SELECT 1 FROM unnest(p_permissions) code WHERE code NOT IN ('IAM_MEMBERS', 'IAM_DEPARTMENTS',
        'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING', 'IAM_SELF_APPROVAL', 'IAM_REVIEW_ALL')) THEN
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
