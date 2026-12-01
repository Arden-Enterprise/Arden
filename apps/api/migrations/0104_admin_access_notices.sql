SET search_path TO arden, public;

-- Decision 0041 slice E (B3, B4): administrator access is visible to the
-- people it concerns. No table: three notification types on the existing
-- notification table, one trigger routine and one Root-only routine.
--
--   DOCUMENT_INSPECTED        the author, when an IAM admin opens an inspection
--                             (with its reason) or Root opens the document detail
--   PUBLICATION_WITHDRAWN     the author, when an administrator withdraws the
--                             publication directly (with its reason)
--   ADMIN_DEPARTMENT_CHANGED  Root, when an IAM admin changes their own primary
--                             department

ALTER TABLE notification DROP CONSTRAINT ck_arden_notification_event_type;
ALTER TABLE notification ADD CONSTRAINT ck_arden_notification_event_type CHECK (event_type IN (
    'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'PUBLICATION_ACTIVE', 'PUBLICATION_FAILED',
    'DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP', 'PRIMARY_DEPARTMENT_CHANGED', 'REVIEWER_GRANT_CREATED',
    'REVIEWER_GRANT_REVOKED', 'PUBLICATION_EXPIRING', 'PUBLICATION_RENEWAL_ON_BEHALF', 'DOCUMENT_SHARED_DIRECT',
    'MAINTENANCE_CASE_UPDATED', 'DOCUMENT_INSPECTED', 'PUBLICATION_WITHDRAWN', 'ADMIN_DEPARTMENT_CHANGED'));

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
    OR (event_type = 'MAINTENANCE_CASE_UPDATED' AND resource_type IS NOT DISTINCT FROM 'MAINTENANCE_CASE'
        AND resource_id IS NOT NULL));

ALTER TABLE notification DROP CONSTRAINT ck_arden_notification_share_details;
ALTER TABLE notification ADD CONSTRAINT ck_arden_notification_share_details CHECK (
    (event_type IN ('DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP', 'DOCUMENT_SHARED_DIRECT')
        AND char_length(btrim(publication_title)) > 0 AND char_length(btrim(shared_by_name)) > 0
        AND expires_on IS NULL AND request_reason IS NULL)
    OR (event_type = 'PUBLICATION_EXPIRING' AND char_length(btrim(publication_title)) > 0
        AND expires_on IS NOT NULL AND shared_by_name IS NULL AND request_reason IS NULL)
    OR (event_type IN ('PUBLICATION_RENEWAL_ON_BEHALF', 'PUBLICATION_WITHDRAWN')
        AND char_length(btrim(publication_title)) > 0 AND char_length(btrim(shared_by_name)) > 0
        AND char_length(btrim(request_reason)) BETWEEN 1 AND 1000 AND expires_on IS NULL)
    -- Root opens a detail without a reason; an IAM inspection always carries one.
    OR (event_type = 'DOCUMENT_INSPECTED'
        AND char_length(btrim(publication_title)) > 0 AND char_length(btrim(shared_by_name)) > 0
        AND (request_reason IS NULL OR char_length(btrim(request_reason)) BETWEEN 1 AND 1000) AND expires_on IS NULL)
    OR (event_type = 'ADMIN_DEPARTMENT_CHANGED' AND char_length(btrim(shared_by_name)) > 0
        AND publication_title IS NULL AND expires_on IS NULL AND request_reason IS NULL)
    OR (event_type NOT IN ('DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP', 'DOCUMENT_SHARED_DIRECT',
            'PUBLICATION_EXPIRING', 'PUBLICATION_RENEWAL_ON_BEHALF', 'PUBLICATION_WITHDRAWN', 'DOCUMENT_INSPECTED',
            'ADMIN_DEPARTMENT_CHANGED')
        AND publication_title IS NULL AND shared_by_name IS NULL AND expires_on IS NULL AND request_reason IS NULL));

-- The name an administrator appears under in a notice: Root's linked account has no name.
CREATE FUNCTION arden.admin_notice_name(p_membership_id uuid, p_organization_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT CASE WHEN iam_membership_has_permission(p_membership_id, p_organization_id, 'ROOT') THEN 'Root'
        ELSE COALESCE((SELECT NULLIF(btrim(a.full_name), '') FROM membership m JOIN account a ON a.id = m.account_id
                        WHERE m.id = p_membership_id), 'An administrator') END
$function$;
REVOKE ALL ON FUNCTION arden.admin_notice_name(uuid, uuid) FROM PUBLIC;

-- One notice to one active member, once per event key.
CREATE FUNCTION arden.insert_admin_notice(p_organization_id uuid, p_recipient_id uuid, p_event_key text,
    p_event_type text, p_resource_type text, p_resource_id uuid, p_title text, p_actor_name text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE inserted uuid;
BEGIN
    INSERT INTO notification (organization_id, recipient_id, event_key, event_type, resource_type, resource_id,
        publication_title, shared_by_name, request_reason)
    SELECT p_organization_id, p_recipient_id, p_event_key, p_event_type, p_resource_type, p_resource_id,
        p_title, p_actor_name, p_reason
     WHERE EXISTS (SELECT 1 FROM membership om
        JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
        JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
        WHERE om.id = p_recipient_id AND om.organization_id = p_organization_id AND om.status = 'ACTIVE')
    ON CONFLICT (event_key, recipient_id) DO NOTHING
    RETURNING id INTO inserted;
    IF inserted IS NOT NULL THEN
        INSERT INTO notification_outbox (notification_id, organization_id) VALUES (inserted, p_organization_id);
    END IF;
END;
$function$;
REVOKE ALL ON FUNCTION arden.insert_admin_notice(uuid, uuid, text, text, text, uuid, text, text, text) FROM PUBLIC;

-- Notices derived from rows the administrator's own action writes, so they
-- commit or roll back with that action.
CREATE FUNCTION arden.notify_admin_access()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid;
    actor uuid;
    version_row record;
    root_member record;
BEGIN
    IF TG_TABLE_NAME = 'inspection' THEN
        IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
        SELECT pv.title, pv.author_id INTO version_row FROM published_version pv WHERE pv.id = NEW.published_version_id;
        IF version_row.author_id IS NULL OR version_row.author_id = NEW.opened_by_id THEN RETURN NEW; END IF;
        PERFORM insert_admin_notice(NEW.organization_id, version_row.author_id, 'inspection:' || NEW.id::text,
            'DOCUMENT_INSPECTED', 'DOCUMENT', NEW.document_id, version_row.title,
            admin_notice_name(NEW.opened_by_id, NEW.organization_id), NEW.reason);
    ELSIF TG_TABLE_NAME = 'review_submission' THEN
        IF TG_OP <> 'UPDATE' OR NEW.publication_state IS DISTINCT FROM 'WITHDRAWN'
            OR OLD.publication_state IS NOT DISTINCT FROM 'WITHDRAWN'
            OR NEW.withdrawn_by_role IS DISTINCT FROM 'ORGANIZATION_ADMIN' THEN RETURN NEW; END IF;
        actor := governance_actor_membership(NEW.organization_id);
        IF actor IS NULL OR actor = NEW.submitted_by_id THEN RETURN NEW; END IF;
        PERFORM insert_admin_notice(NEW.organization_id, NEW.submitted_by_id,
            'withdrawal:' || NEW.id::text || ':' || to_char(NEW.withdrawn_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS.US'),
            'PUBLICATION_WITHDRAWN', 'DOCUMENT', NEW.document_id, NEW.title,
            admin_notice_name(actor, NEW.organization_id), NEW.withdrawal_reason);
    ELSIF TG_TABLE_NAME = 'department_membership' THEN
        IF TG_OP NOT IN ('INSERT', 'UPDATE') OR NEW.is_primary IS DISTINCT FROM true
            OR NEW.status IS DISTINCT FROM 'ACTIVE' THEN RETURN NEW; END IF;
        IF TG_OP = 'UPDATE' AND OLD.is_primary IS NOT DISTINCT FROM NEW.is_primary
            AND OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
        SELECT m.organization_id INTO org FROM membership m WHERE m.id = NEW.membership_id;
        actor := governance_actor_membership(org);
        -- B3: only an administrator moving themselves; Root has no department of its own.
        IF actor IS NULL OR actor <> NEW.membership_id OR NOT org_admin_marker_held(actor, org)
            OR iam_membership_has_permission(actor, org, 'ROOT') THEN RETURN NEW; END IF;
        FOR root_member IN SELECT m.id FROM membership m
             WHERE m.organization_id = org AND m.status = 'ACTIVE'
               AND iam_membership_has_permission(m.id, org, 'ROOT') LOOP
            PERFORM insert_admin_notice(org, root_member.id,
                'admin-department:' || NEW.membership_id::text || ':' || NEW.department_id::text || ':'
                    || to_char(NEW.assigned_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS.US'),
                'ADMIN_DEPARTMENT_CHANGED', 'DEPARTMENT', NEW.department_id, NULL,
                admin_notice_name(actor, org), NULL);
        END LOOP;
    END IF;
    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION arden.notify_admin_access() FROM PUBLIC;

CREATE TRIGGER trg_notify_inspection_author AFTER INSERT ON inspection
    FOR EACH ROW EXECUTE FUNCTION notify_admin_access();
CREATE TRIGGER trg_notify_withdrawal_author AFTER UPDATE OF publication_state ON review_submission
    FOR EACH ROW EXECUTE FUNCTION notify_admin_access();
CREATE TRIGGER trg_notify_admin_department AFTER INSERT OR UPDATE OF is_primary, status ON department_membership
    FOR EACH ROW EXECUTE FUNCTION notify_admin_access();

-- B4: Root opening another person's document detail is audited and notifies
-- the author, at most once per document per UTC day. Returns false when Root
-- opened its own document, which needs neither.
CREATE FUNCTION arden.record_root_document_view(p_published_version_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
    version_row record;
BEGIN
    IF actor IS NULL OR NOT iam_membership_has_permission(actor, org, 'ROOT') THEN
        RAISE EXCEPTION 'Root access is required' USING ERRCODE = '42501';
    END IF;
    SELECT pv.id, pv.title, pv.author_id, pv.document_id INTO version_row
      FROM published_version pv JOIN review_submission s ON s.id = pv.review_submission_id
     WHERE pv.id = p_published_version_id AND s.organization_id = org;
    IF NOT FOUND THEN RAISE EXCEPTION 'Publication not found' USING ERRCODE = 'P0002'; END IF;
    IF version_row.author_id IS NULL OR version_row.author_id = actor THEN RETURN false; END IF;
    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (org, actor, 'KNOWLEDGE_ROOT_DOCUMENT_OPENED', 'SUCCESS', jsonb_build_object(
        'documentId', version_row.document_id, 'publishedVersionId', version_row.id));
    PERFORM insert_admin_notice(org, version_row.author_id,
        'root-view:' || version_row.document_id::text || ':' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
        'DOCUMENT_INSPECTED', 'DOCUMENT', version_row.document_id, version_row.title, 'Root', NULL);
    RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION arden.record_root_document_view(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.record_root_document_view(uuid) TO arden_runtime;
