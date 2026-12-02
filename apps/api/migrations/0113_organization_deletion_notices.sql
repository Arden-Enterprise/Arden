-- Organization deletion, slice 2: durable lifecycle notices (ADR 0044, F02-DEL-AC9,
-- docs/features/organization-deletion/SPEC.md "Lifecycle notice delivery").
-- Forward-only, no new table or column.
--
-- 1. arden.notification accepts two email-only envelope types, ORGANIZATION_DELETION_SCHEDULED and
--    ORGANIZATION_DELETION_CANCELLED, whose resource is the deletion operation. They carry no content:
--    the email is rendered from the organization row and the recipient's account at send time.
--    The existing (event_key, recipient_id) key deduplicates per operation, transition and recipient.
-- 2. An AFTER UPDATE trigger on arden.organization enqueues them in the transaction that schedules or
--    cancels deletion: one notification and one notification_outbox row per active ordinary member
--    (IAM admins included, the hidden Root membership and pending invitees excluded). Cancellation
--    supersedes scheduling notices not yet handed to mail, and is announced only to recipients whose
--    scheduling notice was sent or in flight and who are still active members.
-- 3. Three reviewed definers let arden_notification_worker lease, complete and fail only these
--    envelopes, including while the organization is locked. The ordinary restrictive outbox gate and
--    the worker's table grants are unchanged, so content-bearing notices stay paused. A lease re-checks
--    that the notice still applies (the same pending operation, or a completed cancellation, and an
--    active recipient); a stale envelope is closed as NOTICE_STALE without sending.
-- 4. The Realtime broadcaster must skip these envelopes, so arden_notification_worker may read the notification
--    type (a fixed enumeration, no content) in addition to id, organization and recipient.
-- 5. arden_system.organization_deletion_notice_summary reports aggregate delivery counts for the
--    current operation to Root: queued, accepted by the mail transport, and failed. No addresses.

-- 1. Notification envelope types.
ALTER TABLE arden.notification DROP CONSTRAINT ck_arden_notification_event_type;
ALTER TABLE arden.notification ADD CONSTRAINT ck_arden_notification_event_type CHECK (event_type = ANY (ARRAY[
    'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'PUBLICATION_ACTIVE', 'PUBLICATION_FAILED',
    'DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP', 'PRIMARY_DEPARTMENT_CHANGED', 'REVIEWER_GRANT_CREATED',
    'REVIEWER_GRANT_REVOKED', 'PUBLICATION_EXPIRING', 'PUBLICATION_RENEWAL_ON_BEHALF', 'DOCUMENT_SHARED_DIRECT',
    'MAINTENANCE_CASE_UPDATED', 'DOCUMENT_INSPECTED', 'PUBLICATION_WITHDRAWN', 'ADMIN_DEPARTMENT_CHANGED',
    'ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED']::text[]));

ALTER TABLE arden.notification DROP CONSTRAINT ck_arden_notification_resource;
ALTER TABLE arden.notification ADD CONSTRAINT ck_arden_notification_resource CHECK (
    (event_type = ANY (ARRAY['REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'PUBLICATION_ACTIVE',
        'PUBLICATION_FAILED']::text[]) AND resource_type = 'SUBMISSION' AND resource_id IS NOT NULL)
    OR (event_type = ANY (ARRAY['DOCUMENT_SHARED_PERSONAL', 'DOCUMENT_SHARED_GROUP']::text[])
        AND resource_type = 'PUBLICATION' AND resource_id IS NOT NULL)
    OR (event_type = ANY (ARRAY['PUBLICATION_EXPIRING', 'PUBLICATION_RENEWAL_ON_BEHALF', 'DOCUMENT_INSPECTED',
        'PUBLICATION_WITHDRAWN']::text[]) AND resource_type = 'DOCUMENT' AND resource_id IS NOT NULL)
    OR (event_type = 'DOCUMENT_SHARED_DIRECT' AND resource_type = 'PRIVATE_ITEM' AND resource_id IS NOT NULL)
    OR (event_type = ANY (ARRAY['PRIMARY_DEPARTMENT_CHANGED', 'ADMIN_DEPARTMENT_CHANGED']::text[])
        AND resource_type = 'DEPARTMENT' AND resource_id IS NOT NULL)
    OR (event_type = ANY (ARRAY['REVIEWER_GRANT_CREATED', 'REVIEWER_GRANT_REVOKED']::text[])
        AND resource_type = 'REVIEWER_GRANT' AND resource_id IS NOT NULL)
    OR (event_type = 'MAINTENANCE_CASE_UPDATED' AND NOT (resource_type IS DISTINCT FROM 'MAINTENANCE_CASE')
        AND resource_id IS NOT NULL)
    OR (event_type = ANY (ARRAY['ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED']::text[])
        AND resource_type = 'ORGANIZATION_DELETION' AND resource_id IS NOT NULL));

-- 2. Enqueue lifecycle notices with the transition.
CREATE FUNCTION arden.enqueue_organization_lifecycle_notices()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden, pg_temp AS $$
BEGIN
    IF NEW.status = 'PENDING_DELETION' AND OLD.status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED') THEN
        WITH recipients AS (
            SELECT m.id AS membership_id
              FROM arden.membership m
              JOIN arden.account a ON a.id = m.account_id AND a.status = 'ACTIVE'
             WHERE m.organization_id = NEW.id AND m.status = 'ACTIVE'
               AND NOT arden.iam_membership_has_permission(m.id, NEW.id, 'ROOT')
        ), created AS (
            INSERT INTO arden.notification (organization_id, recipient_id, event_key, event_type, resource_type,
                                            resource_id)
            SELECT NEW.id, r.membership_id, 'organization-deletion:' || NEW.deletion_operation_id || ':scheduled',
                   'ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION', NEW.deletion_operation_id
              FROM recipients r
            ON CONFLICT (event_key, recipient_id) DO NOTHING
            RETURNING id
        )
        INSERT INTO arden.notification_outbox (notification_id, organization_id)
        SELECT c.id, NEW.id FROM created c;
    ELSIF OLD.status = 'PENDING_DELETION' AND NEW.status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED') THEN
        -- Notices not yet handed to mail are superseded; nobody learns of a deletion that was cancelled
        -- before they were told about it.
        UPDATE arden.notification_outbox o
           SET status = 'FAILED', last_error_code = 'NOTICE_SUPERSEDED'
          FROM arden.notification n
         WHERE n.id = o.notification_id AND n.organization_id = OLD.id
           AND n.event_type = 'ORGANIZATION_DELETION_SCHEDULED' AND n.resource_id = OLD.deletion_operation_id
           AND o.status = 'PENDING';
        WITH recipients AS (
            SELECT n.recipient_id AS membership_id
              FROM arden.notification n
              JOIN arden.notification_outbox o ON o.notification_id = n.id AND o.status IN ('SENT', 'LEASED')
              JOIN arden.membership m ON m.id = n.recipient_id AND m.status = 'ACTIVE'
              JOIN arden.account a ON a.id = m.account_id AND a.status = 'ACTIVE'
             WHERE n.organization_id = OLD.id AND n.event_type = 'ORGANIZATION_DELETION_SCHEDULED'
               AND n.resource_id = OLD.deletion_operation_id
        ), created AS (
            INSERT INTO arden.notification (organization_id, recipient_id, event_key, event_type, resource_type,
                                            resource_id)
            SELECT OLD.id, r.membership_id, 'organization-deletion:' || OLD.deletion_operation_id || ':cancelled',
                   'ORGANIZATION_DELETION_CANCELLED', 'ORGANIZATION_DELETION', OLD.deletion_operation_id
              FROM recipients r
            ON CONFLICT (event_key, recipient_id) DO NOTHING
            RETURNING id
        )
        INSERT INTO arden.notification_outbox (notification_id, organization_id)
        SELECT c.id, OLD.id FROM created c;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION arden.enqueue_organization_lifecycle_notices() FROM PUBLIC;

CREATE TRIGGER trg_organization_lifecycle_notices
    AFTER UPDATE OF status ON arden.organization
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION arden.enqueue_organization_lifecycle_notices();

-- 3. Worker routines for lifecycle envelopes only.
CREATE FUNCTION arden.claim_organization_lifecycle_notices(p_worker_id uuid, p_lease_seconds integer,
    p_limit integer)
RETURNS TABLE (outbox_id uuid, event_type text, operation_id uuid, organization_name text,
               delete_after timestamptz, recipient_email text, recipient_name text, attempt_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden, pg_temp AS $$
#variable_conflict use_column
DECLARE candidate record;
BEGIN
    IF p_worker_id IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 600 OR p_limit NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Invalid lifecycle notice lease request' USING ERRCODE = '22023';
    END IF;
    UPDATE arden.notification_outbox o
       SET status = 'FAILED', lease_owner_id = NULL, lease_expires_at = NULL, last_error_code = 'LEASE_EXHAUSTED'
      FROM arden.notification n
     WHERE n.id = o.notification_id
       AND n.event_type IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
       AND o.status = 'LEASED' AND o.lease_expires_at <= now() AND o.attempt_count >= 8;

    FOR candidate IN
        SELECT o.id AS outbox_id, n.event_type, n.resource_id AS operation_id, org.name AS organization_name,
               org.status AS organization_status, org.deletion_operation_id, org.delete_after,
               a.email, a.full_name, m.status AS membership_status, a.status AS account_status,
               o.attempt_count
          FROM arden.notification_outbox o
          JOIN arden.notification n ON n.id = o.notification_id AND n.organization_id = o.organization_id
          JOIN arden.organization org ON org.id = o.organization_id
          JOIN arden.membership m ON m.id = n.recipient_id
          JOIN arden.account a ON a.id = m.account_id
         WHERE n.event_type IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
           AND ((o.status = 'PENDING' AND o.available_at <= now())
             OR (o.status = 'LEASED' AND o.lease_expires_at <= now()))
           AND o.attempt_count < 8
         ORDER BY o.available_at, o.created_at, o.id
         LIMIT p_limit
         FOR UPDATE OF o SKIP LOCKED
    LOOP
        IF candidate.membership_status <> 'ACTIVE' OR candidate.account_status <> 'ACTIVE'
           OR (candidate.event_type = 'ORGANIZATION_DELETION_SCHEDULED'
               AND (candidate.organization_status <> 'PENDING_DELETION'
                    OR candidate.deletion_operation_id IS DISTINCT FROM candidate.operation_id))
           OR (candidate.event_type = 'ORGANIZATION_DELETION_CANCELLED'
               AND candidate.organization_status IN ('PENDING_DELETION', 'PURGING')) THEN
            UPDATE arden.notification_outbox o
               SET status = 'FAILED', lease_owner_id = NULL, lease_expires_at = NULL, last_error_code = 'NOTICE_STALE'
             WHERE o.id = candidate.outbox_id;
            CONTINUE;
        END IF;
        UPDATE arden.notification_outbox o
           SET status = 'LEASED', lease_owner_id = p_worker_id,
               lease_expires_at = now() + make_interval(secs => p_lease_seconds),
               attempt_count = o.attempt_count + 1
         WHERE o.id = candidate.outbox_id;
        outbox_id := candidate.outbox_id;
        event_type := candidate.event_type;
        operation_id := candidate.operation_id;
        organization_name := candidate.organization_name;
        delete_after := CASE WHEN candidate.event_type = 'ORGANIZATION_DELETION_SCHEDULED'
                             THEN candidate.delete_after END;
        recipient_email := candidate.email;
        recipient_name := candidate.full_name;
        attempt_count := candidate.attempt_count + 1;
        RETURN NEXT;
    END LOOP;
END;
$$;

CREATE FUNCTION arden.complete_organization_lifecycle_notice(p_outbox_id uuid, p_worker_id uuid)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    WITH completed AS (
        UPDATE arden.notification_outbox o
           SET status = 'SENT', delivered_at = now(), lease_owner_id = NULL, lease_expires_at = NULL,
               last_error_code = NULL
          FROM arden.notification n
         WHERE o.id = p_outbox_id AND n.id = o.notification_id
           AND n.event_type IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
           AND o.status = 'LEASED' AND o.lease_owner_id = p_worker_id AND o.lease_expires_at > now()
        RETURNING 1)
    SELECT EXISTS (SELECT 1 FROM completed);
$$;

CREATE FUNCTION arden.fail_organization_lifecycle_notice(p_outbox_id uuid, p_worker_id uuid, p_error_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden, pg_temp AS $$
DECLARE v_status text;
BEGIN
    IF p_error_code IS NULL OR p_error_code !~ '^[A-Z0-9_]{1,40}$' THEN
        RAISE EXCEPTION 'Invalid lifecycle notice error code' USING ERRCODE = '22023';
    END IF;
    -- Bounded backoff for a mail outage: 1, 2, 4 ... 60 minutes across eight attempts.
    UPDATE arden.notification_outbox o
       SET status = CASE WHEN o.attempt_count >= 8 THEN 'FAILED' ELSE 'PENDING' END,
           available_at = now() + make_interval(secs => LEAST(3600, 60 * (2 ^ GREATEST(o.attempt_count - 1, 0)))),
           lease_owner_id = NULL, lease_expires_at = NULL, last_error_code = p_error_code
      FROM arden.notification n
     WHERE o.id = p_outbox_id AND n.id = o.notification_id
       AND n.event_type IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
       AND o.status = 'LEASED' AND o.lease_owner_id = p_worker_id
    RETURNING o.status INTO v_status;
    RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION arden.claim_organization_lifecycle_notices(uuid, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION arden.complete_organization_lifecycle_notice(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION arden.fail_organization_lifecycle_notice(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.claim_organization_lifecycle_notices(uuid, integer, integer)
    TO arden_notification_worker;
GRANT EXECUTE ON FUNCTION arden.complete_organization_lifecycle_notice(uuid, uuid) TO arden_notification_worker;
GRANT EXECUTE ON FUNCTION arden.fail_organization_lifecycle_notice(uuid, uuid, text) TO arden_notification_worker;

-- 4. The Realtime broadcaster tells lifecycle envelopes apart by type.
GRANT SELECT (event_type) ON arden.notification TO arden_notification_worker;

-- 5. Root's aggregate view of notice delivery for the current operation.
CREATE FUNCTION arden_system.organization_deletion_notice_summary(p_admin_id uuid, p_organization_id uuid)
RETURNS TABLE (queued integer, accepted integer, failed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE v_operation uuid;
BEGIN
    PERFORM arden_system.require_active_root(p_admin_id);
    SELECT o.deletion_operation_id INTO v_operation FROM arden.organization o WHERE o.id = p_organization_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization is not available' USING ERRCODE = '42704';
    END IF;
    RETURN QUERY
    SELECT count(*) FILTER (WHERE ob.status IN ('PENDING', 'LEASED'))::integer,
           count(*) FILTER (WHERE ob.status = 'SENT')::integer,
           count(*) FILTER (WHERE ob.status = 'FAILED')::integer
      FROM arden.notification n
      JOIN arden.notification_outbox ob ON ob.notification_id = n.id
     WHERE v_operation IS NOT NULL AND n.organization_id = p_organization_id
       AND n.event_type = 'ORGANIZATION_DELETION_SCHEDULED' AND n.resource_id = v_operation;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.organization_deletion_notice_summary(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.organization_deletion_notice_summary(uuid, uuid) TO arden_system_auth;
