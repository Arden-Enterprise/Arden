-- Flow 4 correction tasks reuse the case, its append-only request event and the immutable submission.
ALTER TABLE arden.maintenance_case
    ADD COLUMN correction_request_id uuid REFERENCES arden.case_event(id) ON DELETE SET NULL,
    ADD COLUMN correction_owner_id uuid REFERENCES arden.membership(id) ON DELETE SET NULL,
    ADD COLUMN correction_was_published boolean NOT NULL DEFAULT false;

ALTER TABLE arden.review_submission
    ADD COLUMN correction_request_id uuid REFERENCES arden.case_event(id) DEFERRABLE INITIALLY DEFERRED,
    ADD CONSTRAINT ck_review_submission_correction_content
        CHECK (correction_request_id IS NULL OR request_type = 'CONTENT');
CREATE UNIQUE INDEX review_submission_correction_request ON arden.review_submission (correction_request_id)
    WHERE correction_request_id IS NOT NULL;
CREATE INDEX maintenance_case_correction_request ON arden.maintenance_case (correction_request_id)
    WHERE correction_request_id IS NOT NULL;

-- Used only by the scoped definers below. Membership and current Target Readers are independent gates.
CREATE FUNCTION arden.maintenance_correction_maintainers(p_document uuid)
RETURNS TABLE(membership_id uuid, display_name text)
LANGUAGE sql STABLE SET search_path = arden, pg_temp AS $$
    SELECT DISTINCT m.id, COALESCE(NULLIF(btrim(a.full_name), ''), a.email)
      FROM company_document d
      JOIN current_publication cp ON cp.document_id = d.id AND cp.organization_id = d.organization_id
      JOIN published_version pv ON pv.id = cp.published_version_id
      JOIN review_submission s ON s.id = pv.review_submission_id AND s.publication_state = 'ACTIVE'
      JOIN reader_policy rp ON rp.id = COALESCE(cp.reader_policy_id, pv.reader_policy_id)
      JOIN organization o ON o.id = d.organization_id AND o.status = 'ACTIVE'
      JOIN department dep ON dep.id = d.owner_department_id AND dep.status = 'ACTIVE'
      JOIN department_membership dm ON dm.department_id = dep.id AND dm.status = 'ACTIVE'
      JOIN membership m ON m.id = dm.membership_id AND m.organization_id = d.organization_id AND m.status = 'ACTIVE'
      JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
     WHERE d.id = p_document AND d.status = 'ACTIVE'
       AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND cp.valid_from <= now() AND (cp.valid_until IS NULL OR cp.valid_until > now())
       AND pv.published_at <= now()
       AND COALESCE(publication_expiration_date(pv.id, pv.metadata) >= (now() AT TIME ZONE 'UTC')::date, true)
       AND (rp.mode = 'ORGANIZATION'
         OR (rp.mode = 'DEPARTMENT' AND EXISTS (
           SELECT 1 FROM department_membership rdm JOIN department rd ON rd.id = rdm.department_id AND rd.status = 'ACTIVE'
            WHERE rdm.membership_id = m.id AND rdm.department_id = rp.department_id AND rdm.status = 'ACTIVE'))
         OR (rp.mode = 'SELECTED_MEMBERS' AND EXISTS (
           SELECT 1 FROM policy_reader pr WHERE pr.reader_policy_id = rp.id AND pr.membership_id = m.id)))
$$;
REVOKE ALL ON FUNCTION arden.maintenance_correction_maintainers(uuid) FROM PUBLIC;

-- Maintainers receive instructions only. The report, reviewer discussion and excerpt remain private.
CREATE FUNCTION arden.list_maintenance_correction_tasks(p_document uuid)
RETURNS TABLE(request_id uuid, instruction text, page integer, content_hash text, owned boolean, can_claim boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT c.correction_request_id, e.details->>'body',
           CASE WHEN e.details->'anchor'->>'versionId' = cp.published_version_id::text
                THEN (e.details->'anchor'->>'page')::integer END,
           pv.content_hash, COALESCE(c.correction_owner_id = actor.id, false), owner.membership_id IS NULL
      FROM maintenance_case c
      JOIN case_event e ON e.id = c.correction_request_id AND e.case_id = c.id AND e.organization_id = c.organization_id
      JOIN current_publication cp ON cp.document_id = c.document_id AND cp.organization_id = c.organization_id
      JOIN published_version pv ON pv.id = cp.published_version_id
      CROSS JOIN LATERAL (SELECT governance_actor_membership(c.organization_id) AS id) actor
      JOIN maintenance_correction_maintainers(p_document) viewer ON viewer.membership_id = actor.id
      LEFT JOIN maintenance_correction_maintainers(p_document) owner ON owner.membership_id = c.correction_owner_id
         AND owner.membership_id IS DISTINCT FROM c.assignee_id
     WHERE c.document_id = p_document AND c.reporter_status = 'In Progress'
       AND c.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND actor.id IS DISTINCT FROM c.assignee_id
       AND e.details->>'kind' = 'OWNER_HANDOFF'
       AND NOT EXISTS (SELECT 1 FROM review_submission s WHERE s.correction_request_id = c.correction_request_id)
     ORDER BY e.occurred_at DESC, e.id
$$;
REVOKE ALL ON FUNCTION arden.list_maintenance_correction_tasks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.list_maintenance_correction_tasks(uuid) TO arden_runtime;

-- Called before the publishing transaction locks the draft. Case commands use the same case -> document order.
CREATE FUNCTION arden.lock_maintenance_correction(p_document uuid, p_request uuid, p_take boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden, pg_temp AS $$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    task maintenance_case%ROWTYPE;
BEGIN
    IF actor IS NULL OR p_request IS NULL THEN RETURN false; END IF;
    SELECT c.* INTO task FROM maintenance_case c
     WHERE c.organization_id = org AND c.document_id = p_document AND c.correction_request_id = p_request
       AND c.reporter_status = 'In Progress' AND c.assignee_id IS DISTINCT FROM actor
       AND EXISTS (SELECT 1 FROM maintenance_correction_maintainers(p_document) m WHERE m.membership_id = actor)
       FOR UPDATE;
    IF NOT FOUND OR EXISTS (SELECT 1 FROM review_submission s WHERE s.correction_request_id = p_request) THEN
        RETURN false;
    END IF;
    IF task.correction_owner_id = actor THEN RETURN true; END IF;
    IF p_take IS NOT TRUE OR EXISTS (
        SELECT 1 FROM maintenance_correction_maintainers(p_document) m WHERE m.membership_id = task.correction_owner_id
         AND m.membership_id IS DISTINCT FROM task.assignee_id
    ) THEN RETURN false; END IF;
    UPDATE maintenance_case SET correction_owner_id = actor, revision = revision + 1 WHERE id = task.id;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION arden.lock_maintenance_correction(uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.lock_maintenance_correction(uuid, uuid, boolean) TO arden_runtime;

CREATE FUNCTION arden.validate_maintenance_submission_link()
RETURNS trigger
LANGUAGE plpgsql SET search_path = arden, pg_temp AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.correction_request_id IS DISTINCT FROM OLD.correction_request_id THEN
            RAISE EXCEPTION 'A submitted correction link is immutable' USING ERRCODE = '55000';
        END IF;
    ELSIF NEW.correction_request_id IS NOT NULL AND
          NOT lock_maintenance_correction(NEW.document_id, NEW.correction_request_id, false) THEN
        RAISE EXCEPTION 'The correction request no longer accepts submissions' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER trg_validate_maintenance_submission_link
    BEFORE INSERT OR UPDATE OF correction_request_id ON arden.review_submission
    FOR EACH ROW EXECUTE FUNCTION arden.validate_maintenance_submission_link();

-- Reviewer-facing facts. Core separately gates the exact submission and version before serializing them.
CREATE FUNCTION arden.read_maintenance_correction(p_case uuid)
RETURNS TABLE(owner_name text, has_maintainer boolean, submission_id uuid, submission_status text,
              publication_state text, published_version_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT owner.display_name, EXISTS (
             SELECT 1 FROM maintenance_correction_maintainers(c.document_id) m WHERE m.membership_id <> c.assignee_id),
           s.id, s.status, s.publication_state, pv.id
      FROM maintenance_case c
      LEFT JOIN maintenance_correction_maintainers(c.document_id) owner ON owner.membership_id = c.correction_owner_id
         AND owner.membership_id IS DISTINCT FROM c.assignee_id
      LEFT JOIN review_submission s ON s.correction_request_id = c.correction_request_id
         AND s.document_id = c.document_id AND s.organization_id = c.organization_id
      LEFT JOIN published_version pv ON pv.review_submission_id = s.id AND pv.document_id = c.document_id
     WHERE c.id = p_case AND c.correction_request_id IS NOT NULL
       AND c.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND maintenance_reviewer_eligible(governance_actor_membership(c.organization_id), c.published_version_id)
       AND (c.assignee_id = governance_actor_membership(c.organization_id)
            OR governance_is_org_admin(governance_actor_membership(c.organization_id), c.organization_id))
$$;
REVOKE ALL ON FUNCTION arden.read_maintenance_correction(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.read_maintenance_correction(uuid) TO arden_runtime;

CREATE FUNCTION arden.maintenance_handoff_open(p_document uuid, p_case uuid, p_request uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT actor_can_maintain_published_document(p_document) AND EXISTS (
        SELECT 1 FROM maintenance_case c
         WHERE c.id = p_case AND c.document_id = p_document AND c.reporter_status = 'In Progress'
           AND c.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND ((p_request IS NULL AND c.correction_request_id IS NULL AND NOT EXISTS (
                   SELECT 1 FROM case_event e WHERE e.case_id = c.id AND e.organization_id = c.organization_id
                    AND e.details->>'kind' = 'OWNER_HANDOFF' AND e.details->>'tracked' = 'true'))
             OR (c.correction_request_id = p_request AND
                 EXISTS (SELECT 1 FROM list_maintenance_correction_tasks(p_document) t WHERE t.request_id = p_request)))
    )
$$;
REVOKE ALL ON FUNCTION arden.maintenance_handoff_open(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.maintenance_handoff_open(uuid, uuid, uuid) TO arden_runtime;

-- Stable keys prevent duplicate notifications on transaction retries. No task instructions or replacement
-- metadata travel through these notices. Publication never writes or closes the case.
CREATE FUNCTION arden.notify_maintenance_correction_transition()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden, pg_temp SET arden.organization_id = '' AS $$
DECLARE
    notice_key text;
    notice_message text;
    recipient uuid;
    resource uuid;
    resource_kind text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM organization o WHERE o.id = NEW.organization_id AND o.status = 'ACTIVE') THEN
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'review_submission' THEN
        IF NEW.correction_request_id IS NULL OR
           (OLD.status, OLD.publication_state) IS NOT DISTINCT FROM (NEW.status, NEW.publication_state) THEN
            RETURN NEW;
        END IF;
        IF OLD.publication_state = 'FAILED' AND NEW.publication_state = 'PREPARING' AND NOT EXISTS (
            SELECT 1 FROM maintenance_case c
             WHERE c.correction_request_id = NEW.correction_request_id AND c.organization_id = NEW.organization_id
               AND c.document_id = NEW.document_id AND c.reporter_status = 'In Progress'
        ) THEN
            RAISE EXCEPTION 'This correction request ended' USING ERRCODE = '23514',
                CONSTRAINT = 'ck_maintenance_correction_retry_active';
        END IF;
        notice_message := CASE
            WHEN NEW.publication_state = 'ACTIVE' THEN 'A correction is ready to verify.'
            WHEN NEW.publication_state = 'FAILED' THEN 'A correction could not go live.'
            WHEN NEW.publication_state = 'SUPERSEDED' THEN 'A newer version superseded the correction.'
            WHEN NEW.status = 'REJECTED' THEN 'A correction needs attention after review.'
            WHEN NEW.status = 'WITHDRAWN' THEN 'A correction submission was withdrawn.'
        END;
        IF notice_message IS NULL THEN RETURN NEW; END IF;
        -- Index workers activate snapshots without an actor or organization request context.
        PERFORM set_config('arden.organization_id', NEW.organization_id::text, true);
        SELECT c.assignee_id, c.id INTO recipient, resource FROM maintenance_case c
         WHERE c.correction_request_id = NEW.correction_request_id AND c.organization_id = NEW.organization_id
           AND c.document_id = NEW.document_id AND c.reporter_status = 'In Progress'
           AND maintenance_reviewer_eligible(c.assignee_id, c.published_version_id);
        resource_kind := 'MAINTENANCE_CASE';
        notice_key := 'maintenance:correction:' || NEW.correction_request_id || ':' || NEW.status || ':' || NEW.publication_state;
    ELSE
        IF OLD.correction_request_id IS NULL OR OLD.correction_owner_id IS NULL THEN RETURN NEW; END IF;
        IF OLD.reporter_status <> 'Resolved' AND NEW.reporter_status = 'Resolved' THEN
            notice_message := 'The maintenance case for your correction was resolved.';
            notice_key := 'maintenance:correction-resolved:' || OLD.correction_request_id;
        ELSIF OLD.correction_request_id IS DISTINCT FROM NEW.correction_request_id THEN
            notice_message := CASE WHEN NEW.correction_request_id IS NULL
                THEN 'The correction request was withdrawn.' ELSE 'The correction needs more work.' END;
            notice_key := 'maintenance:correction-ended:' || OLD.correction_request_id;
        ELSE
            RETURN NEW;
        END IF;
        recipient := OLD.correction_owner_id;
        resource := NEW.document_id;
        resource_kind := 'DOCUMENT';
    END IF;
    IF recipient IS NULL OR resource IS NULL THEN RETURN NEW; END IF;
    WITH inserted AS (
        INSERT INTO notification (organization_id, recipient_id, event_key, event_type, resource_type, resource_id, message)
        VALUES (NEW.organization_id, recipient, notice_key, 'MAINTENANCE_CASE_UPDATED', resource_kind, resource, notice_message)
        ON CONFLICT (event_key, recipient_id) DO NOTHING
        RETURNING id, organization_id
    )
    INSERT INTO notification_outbox (notification_id, organization_id)
    SELECT id, organization_id FROM inserted;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION arden.notify_maintenance_correction_transition() FROM PUBLIC;
CREATE TRIGGER trg_maintenance_correction_publication_notice
    AFTER UPDATE OF status, publication_state ON arden.review_submission
    FOR EACH ROW WHEN (NEW.correction_request_id IS NOT NULL)
    EXECUTE FUNCTION arden.notify_maintenance_correction_transition();
CREATE TRIGGER trg_maintenance_correction_case_notice
    AFTER UPDATE OF correction_request_id, reporter_status ON arden.maintenance_case
    FOR EACH ROW WHEN (OLD.correction_request_id IS NOT NULL)
    EXECUTE FUNCTION arden.notify_maintenance_correction_transition();
