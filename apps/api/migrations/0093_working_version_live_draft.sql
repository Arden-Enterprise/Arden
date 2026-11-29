SET search_path TO arden, public;

-- Decision 0040 (rule 1): a company document keeps one open, overwritable
-- working version. Submitting it for review seals that version; sealed versions
-- and versions referenced by a review submission stay immutable. A save after a
-- sealed version opens a new one. Nothing is deleted here and no DELETE grant is
-- added.

-- The history backfill must see all tenants under FORCE ROW LEVEL SECURITY.
-- Run through the privileged operator path; the hosted migration owner cannot do this backfill.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
        RAISE EXCEPTION '0093 requires a privileged operator for the working_version backfill' USING ERRCODE = '42501';
    END IF;
END;
$$;

ALTER TABLE working_version ADD COLUMN sealed_at timestamptz;

-- The current immutability trigger would reject the backfill below.
DROP TRIGGER trg_shared_draft_version_immutable ON working_version;

-- Keep all existing history immutable: only each active document's current
-- version that no submission references stays open.
UPDATE working_version v
   SET sealed_at = v.created_at
  FROM company_document d
 WHERE d.id = v.document_id
   AND (v.version_no <> d.current_version_no
        OR d.status <> 'ACTIVE'
        OR EXISTS (SELECT 1 FROM review_submission s WHERE s.working_version_id = v.id));

CREATE FUNCTION protect_working_version()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = arden, pg_temp AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'working_version is immutable: DELETE is not allowed' USING ERRCODE = '55000';
    END IF;
    IF OLD.sealed_at IS NOT NULL THEN
        RAISE EXCEPTION 'A sealed working version is immutable' USING ERRCODE = '55000';
    END IF;
    IF (NEW.id, NEW.document_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.document_id, OLD.created_at) THEN
        RAISE EXCEPTION 'A working version keeps its identity' USING ERRCODE = '55000';
    END IF;
    IF NEW.version_no < OLD.version_no THEN
        RAISE EXCEPTION 'A working version number cannot go back' USING ERRCODE = '55000';
    END IF;
    -- Sealing, or a version a submission already uses, never changes content or number.
    IF (NEW.sealed_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM review_submission s WHERE s.working_version_id = OLD.id))
       AND (NEW.version_no, NEW.file_uri, NEW.mime_type, NEW.content_hash, NEW.size_bytes)
           IS DISTINCT FROM (OLD.version_no, OLD.file_uri, OLD.mime_type, OLD.content_hash, OLD.size_bytes) THEN
        RAISE EXCEPTION 'A submitted working version is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION protect_working_version() FROM PUBLIC;

CREATE TRIGGER trg_shared_draft_version_immutable
BEFORE UPDATE OR DELETE ON working_version
FOR EACH ROW EXECUTE FUNCTION protect_working_version();

-- Only the active author of an active document may overwrite or seal its open version.
CREATE POLICY flow2_working_version_author_update ON working_version FOR UPDATE TO arden_runtime
    USING (EXISTS (
        SELECT 1 FROM company_document d
          JOIN membership m ON m.id = d.author_id
          JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
         WHERE d.id = working_version.document_id
           AND d.status = 'ACTIVE'
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND m.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
           AND m.status = 'ACTIVE'))
    WITH CHECK (EXISTS (
        SELECT 1 FROM company_document d
          JOIN membership m ON m.id = d.author_id
          JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
         WHERE d.id = working_version.document_id
           AND d.status = 'ACTIVE'
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND m.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
           AND m.status = 'ACTIVE'));

GRANT UPDATE (version_no, file_uri, mime_type, content_hash, size_bytes, sealed_at)
    ON working_version TO arden_runtime;

-- A replaced file object is erased only when no other version still uses it.
CREATE INDEX ix_working_version_file_uri ON working_version (file_uri);

COMMENT ON COLUMN working_version.sealed_at IS
    'Set when the version was submitted for review (or by migration 0093 for history); sealed versions are immutable (decision 0040)';
