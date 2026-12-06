SET search_path TO arden, public;

-- Decision 0050 (F02-REM): Root and Organization admins remove members from an organization.
--   * Root removes any active member except its own hidden membership; an IAM admin holding Members removes ordinary
--     members only; nobody removes themselves.
--   * Removal makes the membership LEFT (final), revokes its role assignments, removes its department memberships and
--     deactivates its reviewer grants, in one transaction, with a required reason in the audit event.
--   * An IAM admin's removal notifies every active Root membership (MEMBER_REMOVED).
--   * A re-invited person gets a new membership: one membership per account and organization that has not left.
-- No table is added. One reviewed SECURITY DEFINER routine (remove_organization_member) is added, because the runtime
-- may not revoke IAM role assignments (0098) and needs Reviewer grants to deactivate grants (0097). It runs as the
-- trusted postgres owner like the other reviewed routines, so it checks the organization lock itself; FORCE RLS does
-- not apply to that owner. Operator-class: apply as the trusted superuser like 0109 and 0116.

-- 1. One membership per account and organization that has not left. No foreign key references the old constraint;
-- earlier LEFT rows stay as history and keep their authorship references.
ALTER TABLE membership DROP CONSTRAINT uq_org_membership_org_user;
CREATE UNIQUE INDEX uq_membership_current_account ON membership (organization_id, account_id)
    WHERE status <> 'LEFT';

-- 2. A LEFT membership is final, and the runtime cannot set LEFT itself: removal goes through the reviewed routine,
-- which runs as its owner, so the Root-only rule for IAM admins cannot be bypassed by another code path.
CREATE FUNCTION arden.guard_membership_departure()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF OLD.status = 'LEFT' AND (NEW.status IS DISTINCT FROM 'LEFT' OR NEW.left_at IS DISTINCT FROM OLD.left_at
        OR NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
        RAISE EXCEPTION 'A removed membership is final' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'LEFT' AND OLD.status IS DISTINCT FROM 'LEFT' AND current_user = 'arden_runtime' THEN
        RAISE EXCEPTION 'Members are removed through remove_organization_member' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION arden.guard_membership_departure() FROM PUBLIC;

CREATE TRIGGER trg_guard_membership_departure BEFORE UPDATE OF status, left_at, account_id, organization_id
    ON membership FOR EACH ROW EXECUTE FUNCTION guard_membership_departure();

-- 3. MEMBER_REMOVED notice to Root. The removed member's display name is kept in publication_title (the notice's
-- subject line), the administrator's name in shared_by_name and the reason in request_reason. The 0113 bodies of
-- these three constraints, plus MEMBER_REMOVED.
ALTER TABLE notification DROP CONSTRAINT ck_arden_notification_event_type;
ALTER TABLE notification ADD CONSTRAINT ck_arden_notification_event_type CHECK (event_type IN (
    'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'PUBLICATION_ACTIVE', 'PUBLICATION_FAILED',
    'DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP', 'PRIMARY_DEPARTMENT_CHANGED', 'REVIEWER_GRANT_CREATED',
    'REVIEWER_GRANT_REVOKED', 'PUBLICATION_EXPIRING', 'PUBLICATION_RENEWAL_ON_BEHALF', 'DOCUMENT_SHARED_DIRECT',
    'MAINTENANCE_CASE_UPDATED', 'DOCUMENT_INSPECTED', 'PUBLICATION_WITHDRAWN', 'ADMIN_DEPARTMENT_CHANGED',
    'ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED', 'MEMBER_REMOVED'));

ALTER TABLE notification DROP CONSTRAINT ck_arden_notification_resource;
ALTER TABLE notification ADD CONSTRAINT ck_arden_notification_resource CHECK (
    (event_type IN ('REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'PUBLICATION_ACTIVE', 'PUBLICATION_FAILED')
        AND resource_type = 'SUBMISSION' AND resource_id IS NOT NULL)
    OR (event_type IN ('DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP')
        AND resource_type = 'PUBLICATION' AND resource_id IS NOT NULL)
    OR (event_type IN ('PUBLICATION_EXPIRING', 'PUBLICATION_RENEWAL_ON_BEHALF', 'DOCUMENT_INSPECTED',
            'PUBLICATION_WITHDRAWN')
        AND resource_type = 'DOCUMENT' AND resource_id IS NOT NULL)
    OR (event_type = 'DOCUMENT_SHARED_DIRECT' AND resource_type = 'PRIVATE_ITEM' AND resource_id IS NOT NULL)
    OR (event_type IN ('PRIMARY_DEPARTMENT_CHANGED', 'ADMIN_DEPARTMENT_CHANGED')
        AND resource_type = 'DEPARTMENT' AND resource_id IS NOT NULL)
    OR (event_type IN ('REVIEWER_GRANT_CREATED', 'REVIEWER_GRANT_REVOKED')
        AND resource_type = 'REVIEWER_GRANT' AND resource_id IS NOT NULL)
    OR (event_type = 'MAINTENANCE_CASE_UPDATED' AND resource_type IN ('MAINTENANCE_CASE', 'DOCUMENT')
        AND resource_id IS NOT NULL)
    OR (event_type IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
        AND resource_type = 'ORGANIZATION_DELETION' AND resource_id IS NOT NULL)
    OR (event_type = 'MEMBER_REMOVED' AND resource_type = 'MEMBERSHIP' AND resource_id IS NOT NULL));

ALTER TABLE notification DROP CONSTRAINT ck_arden_notification_share_details;
ALTER TABLE notification ADD CONSTRAINT ck_arden_notification_share_details CHECK (
    (event_type IN ('DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP', 'DOCUMENT_SHARED_DIRECT')
        AND char_length(btrim(publication_title)) > 0 AND char_length(btrim(shared_by_name)) > 0
        AND expires_on IS NULL AND request_reason IS NULL)
    OR (event_type = 'PUBLICATION_EXPIRING' AND char_length(btrim(publication_title)) > 0
        AND expires_on IS NOT NULL AND shared_by_name IS NULL AND request_reason IS NULL)
    OR (event_type IN ('PUBLICATION_RENEWAL_ON_BEHALF', 'PUBLICATION_WITHDRAWN', 'MEMBER_REMOVED')
        AND char_length(btrim(publication_title)) > 0 AND char_length(btrim(shared_by_name)) > 0
        AND char_length(btrim(request_reason)) BETWEEN 1 AND 1000 AND expires_on IS NULL)
    OR (event_type = 'DOCUMENT_INSPECTED'
        AND char_length(btrim(publication_title)) > 0 AND char_length(btrim(shared_by_name)) > 0
        AND (request_reason IS NULL OR char_length(btrim(request_reason)) BETWEEN 1 AND 1000) AND expires_on IS NULL)
    OR (event_type = 'ADMIN_DEPARTMENT_CHANGED' AND char_length(btrim(shared_by_name)) > 0
        AND publication_title IS NULL AND expires_on IS NULL AND request_reason IS NULL)
    OR (event_type NOT IN ('DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP', 'DOCUMENT_SHARED_DIRECT',
            'PUBLICATION_EXPIRING', 'PUBLICATION_RENEWAL_ON_BEHALF', 'PUBLICATION_WITHDRAWN', 'DOCUMENT_INSPECTED',
            'ADMIN_DEPARTMENT_CHANGED', 'MEMBER_REMOVED')
        AND publication_title IS NULL AND shared_by_name IS NULL AND expires_on IS NULL AND request_reason IS NULL));

-- 4. Serialize Root's permission writes with departure and the other member access writes in Core.
-- Keep the callable signature, owner, ACL and behavior from 0116; add the membership lock before the active check.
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
    PERFORM pg_advisory_xact_lock(hashtext(p_organization_id::text), hashtext(p_membership_id::text));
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

-- 5. The removal itself. The actor is the current account's active membership in the current organization context.
-- Returns REMOVED, NOT_FOUND (actor lacks authority, or the target is not an active, listed member) or NOT_ALLOWED
-- (self-removal, or an IAM admin removed by someone other than Root).
CREATE FUNCTION arden.remove_organization_member(p_membership_id uuid, p_reason text, p_request_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid;
    actor_is_root boolean;
    target record;
    target_is_admin boolean;
    reason text := btrim(COALESCE(p_reason, ''));
    revoked_roles integer;
    removed_departments integer;
    deactivated_grants integer;
    root_member record;
BEGIN
    IF char_length(reason) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'A removal reason of 1 to 1000 characters is required' USING ERRCODE = '22023';
    END IF;
    IF org IS NULL OR share_organization_lifecycle_lock(org) THEN RETURN 'NOT_FOUND'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext(org::text), hashtext(p_membership_id::text));
    actor := governance_actor_membership(org);
    IF actor IS NULL THEN RETURN 'NOT_FOUND'; END IF;
    actor_is_root := iam_membership_has_permission(actor, org, 'ROOT');
    IF NOT actor_is_root AND NOT (org_admin_marker_held(actor, org)
        AND iam_membership_has_permission(actor, org, 'IAM_MEMBERS')) THEN
        RETURN 'NOT_FOUND';
    END IF;

    SELECT m.id, m.status, COALESCE(NULLIF(btrim(a.full_name), ''), a.email) AS display_name
      INTO target
      FROM membership m JOIN account a ON a.id = m.account_id
     WHERE m.id = p_membership_id AND m.organization_id = org
       FOR UPDATE OF m;
    IF NOT FOUND OR target.status <> 'ACTIVE' OR iam_membership_has_permission(target.id, org, 'ROOT') THEN
        RETURN 'NOT_FOUND';
    END IF;
    IF target.id = actor THEN RETURN 'NOT_ALLOWED'; END IF;
    target_is_admin := org_admin_marker_held(target.id, org);
    IF target_is_admin AND NOT actor_is_root THEN RETURN 'NOT_ALLOWED'; END IF;

    -- LEFT first, so notice triggers fired by the revocations below skip the departed member.
    UPDATE membership SET status = 'LEFT', left_at = now() WHERE id = target.id;
    UPDATE role_assignment SET status = 'REVOKED' WHERE membership_id = target.id AND status = 'ACTIVE';
    GET DIAGNOSTICS revoked_roles = ROW_COUNT;
    UPDATE department_membership SET is_primary = false, status = 'REMOVED', removed_at = now()
     WHERE membership_id = target.id AND status <> 'REMOVED';
    GET DIAGNOSTICS removed_departments = ROW_COUNT;
    UPDATE reviewer_grant SET status = 'INACTIVE'
     WHERE reviewer_id = target.id AND organization_id = org AND status = 'ACTIVE';
    GET DIAGNOSTICS deactivated_grants = ROW_COUNT;

    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (org, actor, 'ORGANIZATION_MEMBER_REMOVED', 'SUCCESS', jsonb_build_object(
        'membershipId', target.id, 'reason', reason, 'removedByRoot', actor_is_root,
        'removedAdministrator', target_is_admin, 'revokedRoleAssignments', revoked_roles,
        'removedDepartmentMemberships', removed_departments, 'deactivatedReviewerGrants', deactivated_grants,
        'requestId', p_request_id));

    IF NOT actor_is_root THEN
        FOR root_member IN SELECT m.id FROM membership m
             WHERE m.organization_id = org AND m.status = 'ACTIVE'
               AND iam_membership_has_permission(m.id, org, 'ROOT') LOOP
            PERFORM insert_admin_notice(org, root_member.id, 'member-removed:' || target.id::text,
                'MEMBER_REMOVED', 'MEMBERSHIP', target.id, target.display_name,
                admin_notice_name(actor, org), reason);
        END LOOP;
    END IF;
    RETURN 'REMOVED';
END;
$function$;
REVOKE ALL ON FUNCTION arden.remove_organization_member(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.remove_organization_member(uuid, text, text) TO arden_runtime;
