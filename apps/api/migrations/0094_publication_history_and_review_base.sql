SET search_path TO arden, public;

-- Decision 0040: no guessed base for legacy submissions. A recorded NULL means
-- first publication; an unrecorded NULL means comparison is not available.
ALTER TABLE review_submission
    ADD COLUMN base_published_version_id uuid,
    ADD COLUMN base_published_version_recorded boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT ck_submission_recorded_base CHECK
        (base_published_version_id IS NULL OR (base_published_version_recorded AND request_type = 'CONTENT'));

-- A publication belongs to exactly one company document, whose organization is
-- already enforced by validate_shared_submission. This composite FK additionally
-- forbids using another document's base, including one in another organization.
ALTER TABLE published_version ADD CONSTRAINT uq_published_version_document UNIQUE (id, document_id);
ALTER TABLE review_submission ADD CONSTRAINT fk_submission_base_publication
    FOREIGN KEY (base_published_version_id, document_id)
    REFERENCES published_version (id, document_id) ON UPDATE RESTRICT ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION arden.protect_flow2_submission_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF (NEW.base_published_version_id, NEW.base_published_version_recorded)
       IS DISTINCT FROM (OLD.base_published_version_id, OLD.base_published_version_recorded) THEN
        RAISE EXCEPTION 'Submitted publication base is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.working_version_id IS NOT NULL AND
       (NEW.working_version_id, NEW.document_id, NEW.snapshot_version_no,
        NEW.organization_id, NEW.submitted_by_id,
        NEW.target_scope, NEW.target_department_id, NEW.owner_department_id,
        NEW.title, NEW.classification,
        NEW.policy_version, NEW.review_rule, NEW.file_uri, NEW.mime_type,
        NEW.content_hash, NEW.submit_request_id, NEW.proposed_reader_policy_id,
        NEW.keywords, NEW.change_description,
        NEW.request_type, NEW.request_reason, NEW.target_published_version_id,
        NEW.renewal_valid_until, NEW.on_behalf_of_author, NEW.author_response_deadline)
       IS DISTINCT FROM
       (OLD.working_version_id, OLD.document_id, OLD.snapshot_version_no,
        OLD.organization_id, OLD.submitted_by_id,
        OLD.target_scope, OLD.target_department_id, OLD.owner_department_id,
        OLD.title, OLD.classification,
        OLD.policy_version, OLD.review_rule, OLD.file_uri, OLD.mime_type,
        OLD.content_hash, OLD.submit_request_id, OLD.proposed_reader_policy_id,
        OLD.keywords, OLD.change_description,
        OLD.request_type, OLD.request_reason, OLD.target_published_version_id,
        OLD.renewal_valid_until, OLD.on_behalf_of_author, OLD.author_response_deadline) THEN
        RAISE EXCEPTION 'Submitted snapshot is immutable' USING ERRCODE = '55000';
    END IF;
    IF NEW.approved_reader_policy_id IS DISTINCT FROM OLD.approved_reader_policy_id
       AND (OLD.approved_reader_policy_id IS NOT NULL OR NEW.approved_reader_policy_id IS NULL
            OR OLD.proposed_reader_policy_id IS NULL
            OR OLD.status <> 'PENDING_REVIEW' OR NEW.status <> 'APPROVED') THEN
        RAISE EXCEPTION 'Approved readers are recorded once, at approval' USING ERRCODE = '55000';
    END IF;
    IF OLD.proposed_reader_policy_id IS NOT NULL AND OLD.status = 'PENDING_REVIEW' AND NEW.status = 'APPROVED'
       AND NEW.approved_reader_policy_id IS NULL THEN
        RAISE EXCEPTION 'Approving proposed readers must record the approved readers' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$function$;

-- validate_shared_submission is an AFTER constraint trigger: assigning NEW there
-- would not persist. Capture in this trigger-only BEFORE INSERT executor instead.
CREATE FUNCTION capture_review_submission_base()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden, pg_temp AS $$
BEGIN
    NEW.base_published_version_id := NULL;
    NEW.base_published_version_recorded := false;
    IF NEW.request_type = 'CONTENT' AND NEW.working_version_id IS NOT NULL THEN
        -- The submit command and atomic activation both lock this company
        -- document; capture remains serialized with replacement publication.
        PERFORM 1 FROM company_document d
         WHERE d.id = NEW.document_id AND d.organization_id = NEW.organization_id FOR UPDATE;
        SELECT cp.published_version_id INTO NEW.base_published_version_id
          FROM current_publication cp
         WHERE cp.document_id = NEW.document_id AND cp.organization_id = NEW.organization_id;
        NEW.base_published_version_recorded := true;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION capture_review_submission_base() FROM PUBLIC;
CREATE TRIGGER trg_capture_review_submission_base BEFORE INSERT ON review_submission
FOR EACH ROW EXECUTE FUNCTION capture_review_submission_base();

-- Narrow RLS prerequisite. The public history query below remains INVOKER;
-- this helper sees both current and historical frozen reader policies without
-- recursion through published_version's own SELECT policy. Trusted operator owner
-- is preserved in the reviewed recovery inventory; FORCE RLS is unchanged.
CREATE FUNCTION publication_history_access_ids(p_document_id uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = arden, pg_temp AS $$
    SELECT pv.id
      FROM current_publication cp
      JOIN company_document d ON d.id = cp.document_id AND d.organization_id = cp.organization_id
      JOIN published_version current_pv ON current_pv.id = cp.published_version_id
          AND current_pv.document_id = d.id
      JOIN review_submission current_s ON current_s.id = current_pv.review_submission_id
      JOIN published_version pv ON pv.document_id = d.id
      JOIN review_submission s ON s.id = pv.review_submission_id AND s.organization_id = cp.organization_id
     WHERE d.id = p_document_id AND d.status = 'ACTIVE'
       AND cp.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND cp.valid_from <= now() AND (cp.valid_until IS NULL OR cp.valid_until > now())
       AND current_pv.published_at <= now() AND pv.published_at <= now()
       AND current_s.publication_state = 'ACTIVE'
       AND s.publication_state IN ('ACTIVE', 'SUPERSEDED')
       AND actor_in_reader_selection(current_pv.reader_policy_id)
       AND actor_in_reader_selection(pv.reader_policy_id);
$$;
REVOKE ALL ON FUNCTION publication_history_access_ids(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION publication_history_access_ids(uuid) TO arden_runtime;

CREATE POLICY flow2_published_history_reader_read ON published_version
FOR SELECT TO arden_runtime USING
    (id IN (SELECT publication_history_access_ids(published_version.document_id)));

CREATE FUNCTION readable_document_versions(p_document_id uuid)
RETURNS TABLE(id uuid, label text, published_at timestamptz, is_current boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = arden, pg_temp AS $$
    SELECT pv.id, NULLIF(btrim(pv.metadata->>'version'), ''), pv.published_at,
           cp.published_version_id = pv.id
      FROM published_version pv
      JOIN current_publication cp ON cp.document_id = pv.document_id
     WHERE pv.document_id = p_document_id
       AND pv.id IN (SELECT publication_history_access_ids(p_document_id))
     ORDER BY pv.published_at DESC, pv.id DESC;
$$;
REVOKE ALL ON FUNCTION readable_document_versions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION readable_document_versions(uuid) TO arden_runtime;

-- This entry point grants only the recorded base of an authorized pending
-- content review. It does not make historical rows generally reader-visible.
CREATE FUNCTION review_submission_base_version(p_submission_id uuid)
RETURNS TABLE(published_version_id uuid, label text, published_at timestamptz,
              file_uri text, mime_type text, content_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT pv.id, NULLIF(btrim(pv.metadata->>'version'), ''), pv.published_at,
           pv.file_uri, original.mime_type, pv.content_hash
      FROM review_submission s
      JOIN published_version pv ON pv.id = s.base_published_version_id AND pv.document_id = s.document_id
      JOIN review_submission original ON original.id = pv.review_submission_id
      JOIN company_document d ON d.id = s.document_id AND d.organization_id = s.organization_id
     WHERE s.id = p_submission_id
       AND s.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND s.request_type = 'CONTENT' AND s.status = 'PENDING_REVIEW' AND s.policy_version = 1
       AND s.base_published_version_recorded
       AND governance_actor_membership(s.organization_id) IS NOT NULL
       AND (governance_is_org_admin(governance_actor_membership(s.organization_id), s.organization_id)
            OR actor_has_review_scope(s.organization_id, s.owner_department_id,
                                      s.classification, s.target_scope, s.review_rule));
$$;
REVOKE ALL ON FUNCTION review_submission_base_version(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION review_submission_base_version(uuid) TO arden_runtime;
