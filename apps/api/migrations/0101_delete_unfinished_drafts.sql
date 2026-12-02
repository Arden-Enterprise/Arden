SET search_path TO arden, public;

-- F07-AC8: retain review/audit history and private originals. This is disposal
-- through the existing archived state, not a physical content purge.
GRANT UPDATE (status) ON company_document TO arden_runtime;

-- Preserve the active-author USING rule; admit only its own archived result.
-- Archived rows cannot be edited or restored through this policy.
ALTER POLICY shared_draft_author_update ON company_document
WITH CHECK (status IN ('ACTIVE', 'ARCHIVED') AND source_published_version_id IS NULL
    AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
    AND EXISTS (
        SELECT 1 FROM membership m
        JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
        JOIN organization o ON o.id = m.organization_id AND o.status = 'ACTIVE'
        WHERE m.id = company_document.author_id
          AND m.organization_id = company_document.organization_id
          AND m.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
          AND m.status = 'ACTIVE'));

CREATE FUNCTION protect_unfinished_draft_deletion()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = arden, pg_temp AS $$
BEGIN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ARCHIVED' THEN
        RAISE EXCEPTION 'A deleted draft cannot be restored' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM review_submission s WHERE s.document_id = OLD.id
               AND s.status IN ('PENDING_REVIEW', 'APPROVED')) THEN
        RAISE EXCEPTION 'Only an unfinished draft can be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION protect_unfinished_draft_deletion() FROM PUBLIC;
CREATE TRIGGER trg_unfinished_draft_deletion BEFORE UPDATE OF status ON company_document
FOR EACH ROW EXECUTE FUNCTION protect_unfinished_draft_deletion();

-- Serialize even direct runtime submission inserts with disposal. Acquire the
-- parent lock before checking its state, so a waiting insert sees the commit.
CREATE FUNCTION lock_content_submission_document()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = arden, pg_temp AS $$
DECLARE document_status text;
BEGIN
    IF NEW.request_type <> 'CONTENT' THEN RETURN NEW; END IF;
    SELECT status INTO document_status FROM company_document
     WHERE id = NEW.document_id AND organization_id = NEW.organization_id FOR UPDATE;
    IF document_status IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'The draft is unavailable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION lock_content_submission_document() FROM PUBLIC;
CREATE TRIGGER trg_00_lock_content_submission_document BEFORE INSERT ON review_submission
FOR EACH ROW EXECUTE FUNCTION lock_content_submission_document();
