SET search_path TO arden, public;

-- Decision 0041 slice C2: PostgreSQL checks the same IAM permissions as Core
-- (C1, migration 0096). No table and no new definer: two existing helper
-- functions and one reviewed definer body change, and restrictive policies
-- narrow admin-mode writes.

-- Whether a membership holds an active IAM permission role on its organization scope.
CREATE FUNCTION arden.iam_membership_has_permission(p_membership_id uuid, p_organization_id uuid, p_role_code text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_membership_id IS NOT NULL AND EXISTS (SELECT 1 FROM role_assignment ra
      JOIN role r ON r.id = ra.role_id AND r.code = p_role_code AND r.is_system AND r.organization_id IS NULL
       AND r.status = 'ACTIVE'
      JOIN access_scope scope ON scope.id = ra.access_scope_id
       AND scope.organization_id = p_organization_id AND scope.scope = 'ORGANIZATION' AND scope.status = 'ACTIVE'
     WHERE ra.membership_id = p_membership_id AND ra.status = 'ACTIVE'
       AND ra.valid_from <= now() AND (ra.valid_until IS NULL OR ra.valid_until > now()))
$function$;
REVOKE ALL ON FUNCTION arden.iam_membership_has_permission(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.iam_membership_has_permission(uuid, uuid, text) TO arden_runtime;

-- Governance, renewal-on-behalf, monitor and maintenance oversight are Document
-- governance. Review authority of admins also flows through this helper; Root
-- replaces it in slice D, and until then every IAM admin holds the permission.
CREATE OR REPLACE FUNCTION arden.governance_is_org_admin(p_membership_id uuid, p_organization_id uuid)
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
      AND iam_membership_has_permission(p_membership_id, p_organization_id, 'IAM_DOCUMENT_GOVERNANCE')
$function$;

CREATE OR REPLACE FUNCTION arden.maintenance_actor_is_admin(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT EXISTS (
        SELECT 1
          FROM membership om
          JOIN role_assignment ra ON ra.membership_id = om.id
          JOIN role r ON r.id = ra.role_id AND r.code = 'ORG_ADMIN' AND r.is_system AND r.status = 'ACTIVE'
          JOIN access_scope s ON s.id = ra.access_scope_id
           AND s.organization_id = om.organization_id AND s.scope = 'ORGANIZATION' AND s.status = 'ACTIVE'
         WHERE om.id = maintenance_actor_membership(p_organization_id)
           AND ra.status = 'ACTIVE'
           AND ra.valid_from <= now()
           AND (ra.valid_until IS NULL OR ra.valid_until > now()))
       AND iam_membership_has_permission(maintenance_actor_membership(p_organization_id), p_organization_id,
           'IAM_DOCUMENT_GOVERNANCE');
$function$;

-- Direct-share settings need the Sharing permission, not Document governance.
CREATE OR REPLACE FUNCTION arden.update_organization_direct_share_settings(p_organization_id uuid, p_enabled boolean,
    p_recipient_limit integer, p_request_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    editor_id uuid := governance_actor_membership(p_organization_id);
BEGIN
    IF NOT iam_membership_has_permission(editor_id, p_organization_id, 'IAM_SHARING') THEN
        RETURN false;
    END IF;

    UPDATE organization
       SET direct_share_enabled = p_enabled,
           direct_share_recipient_limit = p_recipient_limit,
           direct_share_updated_by_id = editor_id,
           direct_share_updated_at = now()
     WHERE id = p_organization_id AND status = 'ACTIVE';
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (p_organization_id, editor_id, 'DIRECT_SHARE_SETTINGS_UPDATED', 'SUCCESS',
            jsonb_build_object('enabled', p_enabled, 'recipientLimit', p_recipient_limit,
                               'requestId', p_request_id));
    RETURN true;
END;
$function$;

-- Admin-mode writes need the area's permission. The check applies only while
-- Core runs in admin mode (arden.org_admin), so member paths such as accepting an
-- invitation are unaffected; the creator's own bootstrap transaction is exempt.
CREATE FUNCTION arden.iam_admin_write_allowed(p_role_codes text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT current_setting('arden.org_admin', true) IS DISTINCT FROM 'true'
        OR EXISTS (SELECT 1 FROM organization o
                    WHERE o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                      AND o.created_by_account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
                      AND o.created_at = transaction_timestamp())
        OR EXISTS (SELECT 1 FROM membership om CROSS JOIN unnest(p_role_codes) AS code
                    WHERE om.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                      AND om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
                      AND om.status = 'ACTIVE'
                      AND iam_membership_has_permission(om.id, om.organization_id, code))
$function$;
REVOKE ALL ON FUNCTION arden.iam_admin_write_allowed(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.iam_admin_write_allowed(text[]) TO arden_runtime;

DO $iam_policies$
DECLARE
    area record;
    command text;
BEGIN
    FOR area IN SELECT * FROM (VALUES
        ('invitation', ARRAY['IAM_MEMBERS']),
        ('membership', ARRAY['IAM_MEMBERS']),
        ('department_membership', ARRAY['IAM_MEMBERS', 'IAM_DEPARTMENTS']),
        ('role_assignment', ARRAY['IAM_MEMBERS', 'IAM_DEPARTMENTS']),
        ('department', ARRAY['IAM_DEPARTMENTS']),
        ('access_scope', ARRAY['IAM_DEPARTMENTS']),
        ('role', ARRAY['IAM_DEPARTMENTS']),
        ('role_permission', ARRAY['IAM_DEPARTMENTS']),
        ('reviewer_grant', ARRAY['IAM_REVIEWER_GRANTS']),
        ('handbook', ARRAY['IAM_DOCUMENT_GOVERNANCE']),
        ('handbook_placement', ARRAY['IAM_DOCUMENT_GOVERNANCE'])) AS t(table_name, role_codes)
    LOOP
        FOREACH command IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
            EXECUTE format('CREATE POLICY %I ON arden.%I AS RESTRICTIVE FOR %s TO arden_runtime %s',
                'iam_' || area.table_name || '_' || lower(command), area.table_name, command,
                CASE command
                    WHEN 'INSERT' THEN format('WITH CHECK (arden.iam_admin_write_allowed(%L))', area.role_codes)
                    WHEN 'UPDATE' THEN format('USING (arden.iam_admin_write_allowed(%L)) WITH CHECK (arden.iam_admin_write_allowed(%L))',
                        area.role_codes, area.role_codes)
                    ELSE format('USING (arden.iam_admin_write_allowed(%L))', area.role_codes)
                END);
        END LOOP;
    END LOOP;
END;
$iam_policies$;
