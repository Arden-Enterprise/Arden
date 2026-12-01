SET LOCAL lock_timeout = '5s';
SET LOCAL row_security = off;
LOCK TABLE arden.uploaded_pdf IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM arden.uploaded_pdf WHERE legacy_working_version_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Detach backfilled PDF files before removing their legacy reference';
    END IF;
    IF EXISTS (
        SELECT 1 FROM arden.uploaded_pdf p
        JOIN (
            SELECT file_uri FROM arden.working_version
            UNION ALL SELECT file_uri FROM arden.review_submission
            UNION ALL SELECT file_uri FROM arden.published_version
            UNION ALL SELECT file_uri FROM arden.private_version
        ) AS retained USING (file_uri)
    ) THEN
        RAISE EXCEPTION 'Uploaded PDF still points at a retained document file';
    END IF;
END;
$$;

ALTER POLICY uploaded_pdf_owner_insert ON arden.uploaded_pdf
    WITH CHECK (arden.actor_owns_private_membership(owner_id) AND removed_at IS NULL
       AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid);

ALTER TABLE arden.uploaded_pdf DROP COLUMN legacy_working_version_id;
