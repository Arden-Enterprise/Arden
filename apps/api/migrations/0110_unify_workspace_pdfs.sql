SET LOCAL search_path TO arden, public;
SET LOCAL lock_timeout = '5s';
SET LOCAL row_security = off;

-- The release must stop writers before this operator migration. Keep all source
-- IDs and object URIs so links and independently stored publishing copies survive.
LOCK TABLE uploaded_pdf, private_document, private_version, direct_share IN ACCESS EXCLUSIVE MODE;

ALTER TABLE private_document
    ADD COLUMN pdf_upload_request_id uuid,
    ADD COLUMN pdf_upload_request_hash text,
    ADD CONSTRAINT uq_private_pdf_upload_request UNIQUE (workspace_id, pdf_upload_request_id);

INSERT INTO private_workspace (membership_id, name)
SELECT DISTINCT owner_id, 'Private workspace' FROM uploaded_pdf
ON CONFLICT (membership_id) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM uploaded_pdf p
        JOIN membership m ON m.id = p.owner_id
        WHERE p.organization_id <> m.organization_id
    ) OR EXISTS (SELECT 1 FROM uploaded_pdf p JOIN private_document d USING (id)) THEN
        RAISE EXCEPTION 'Cannot safely identify the workspace or preserve the ID of an uploaded PDF';
    END IF;
END;
$$;

INSERT INTO private_document (
    id, workspace_id, title, status, current_version_no, created_at, updated_at,
    trashed_at, trash_batch_id, pdf_upload_request_id, pdf_upload_request_hash
)
SELECT p.id, w.id, CASE WHEN p.removed_at IS NULL THEN p.name ELSE '' END,
       CASE WHEN p.removed_at IS NULL THEN 'ACTIVE' ELSE 'PURGED' END,
       1, p.created_at, COALESCE(p.removed_at, p.created_at),
       p.removed_at, CASE WHEN p.removed_at IS NOT NULL THEN p.id END,
       p.create_request_id, p.create_request_hash
FROM uploaded_pdf p
JOIN private_workspace w ON w.membership_id = p.owner_id;

INSERT INTO private_version (document_id, version_no, file_uri, mime_type, content_hash, size_bytes, created_by_id, created_at, sealed_at)
SELECT id, 1, file_uri, 'application/pdf', content_hash, size_bytes, owner_id, created_at, created_at
FROM uploaded_pdf;

ALTER TABLE private_version ADD CONSTRAINT uq_private_version_document_id UNIQUE (document_id, id);
ALTER TABLE direct_share
    ADD COLUMN private_version_id uuid,
    ADD CONSTRAINT fk_direct_share_private_version FOREIGN KEY (document_id, private_version_id)
        REFERENCES private_version (document_id, id);
ALTER TABLE direct_share DROP CONSTRAINT ck_direct_share_source;

-- Preserve recipient link IDs and audit history. A pinned recipient cannot read
-- the latest content through the live-private-share RLS path.
ALTER TABLE direct_share DISABLE TRIGGER trg_private_item_share_immutable;
UPDATE direct_share s
SET document_id = s.uploaded_pdf_id, private_version_id = v.id, uploaded_pdf_id = NULL
FROM private_version v
WHERE v.document_id = s.uploaded_pdf_id AND v.version_no = 1;

-- Historical working-copy grants for migrated originals share the same owner
-- management and revocation target, while their bytes remain in working_version.
UPDATE direct_share s SET document_id = p.id
FROM uploaded_pdf p
WHERE p.id = s.company_document_id AND p.owner_id = s.owner_id AND p.organization_id = s.organization_id;
ALTER TABLE direct_share ENABLE TRIGGER trg_private_item_share_immutable;

ALTER POLICY private_item_share_owner_insert ON direct_share
WITH CHECK (
    revoked_at IS NULL
    AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
    AND actor_owns_private_membership(owner_id)
    AND direct_sharing_enabled()
    AND EXISTS (SELECT 1 FROM knowledge_reader_directory('', ARRAY[recipient_id]))
    AND (
        (company_document_id IS NULL AND EXISTS (
            SELECT 1 FROM private_document d JOIN private_workspace w ON w.id = d.workspace_id
             WHERE d.id = direct_share.document_id AND w.membership_id = direct_share.owner_id
               AND d.status = 'ACTIVE' AND d.trashed_at IS NULL
               AND (direct_share.private_version_id IS NULL OR EXISTS (
                   SELECT 1 FROM private_version v WHERE v.id = direct_share.private_version_id
                     AND v.document_id = d.id AND v.version_no = d.current_version_no
                     AND v.sealed_at IS NOT NULL AND v.mime_type = 'application/pdf'
                     AND d.title = direct_share.shared_title
               ))
        ))
        OR EXISTS (
            SELECT 1 FROM company_document d JOIN working_version v ON v.document_id = d.id
             WHERE d.id = direct_share.company_document_id AND d.author_id = direct_share.owner_id
               AND d.organization_id = direct_share.organization_id AND d.status = 'ACTIVE'
               AND v.id = direct_share.working_version_id AND v.version_no = d.current_version_no
               AND v.sealed_at IS NOT NULL AND v.mime_type = 'application/pdf'
               AND d.title = direct_share.shared_title
               AND direct_share.document_id IS NOT DISTINCT FROM (
                   SELECT p.id FROM private_document p JOIN private_workspace w ON w.id = p.workspace_id
                   WHERE p.id = d.id AND w.membership_id = d.author_id
                     AND p.status = 'ACTIVE' AND p.trashed_at IS NULL
               )
               AND NOT EXISTS (
                   SELECT 1 FROM private_document p JOIN private_workspace w ON w.id = p.workspace_id
                   WHERE p.id = d.id AND w.membership_id = d.author_id
                     AND (p.status <> 'ACTIVE' OR p.trashed_at IS NOT NULL)
               )
        )
    ));

CREATE OR REPLACE FUNCTION actor_can_read_direct_share(p_draft_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = arden, pg_temp AS $$
    SELECT direct_sharing_enabled() AND EXISTS (
        SELECT 1 FROM direct_share s
         WHERE s.document_id = p_draft_id AND s.revoked_at IS NULL
           AND s.private_version_id IS NULL AND s.company_document_id IS NULL
           AND s.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND actor_owns_private_membership(s.recipient_id)
           AND EXISTS (SELECT 1 FROM knowledge_reader_directory('', ARRAY[s.owner_id])));
$$;

CREATE OR REPLACE FUNCTION list_shared_company_files(p_share_id uuid)
RETURNS TABLE (draft_id uuid, title text, mime_type text, source_uri text, content_hash text,
               current_version_no integer, owner_membership_id uuid, shared_at timestamptz, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT s.id, s.shared_title, 'application/pdf'::text,
           COALESCE(pv.file_uri, v.file_uri), COALESCE(pv.content_hash, v.content_hash),
           COALESCE(pv.version_no, v.version_no), s.owner_id, s.created_at, s.created_at
      FROM direct_share s
      JOIN organization o ON o.id = s.organization_id AND o.status = 'ACTIVE' AND o.direct_share_enabled
      JOIN membership m ON m.id = s.owner_id AND m.organization_id = o.id AND m.status = 'ACTIVE'
      JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
      LEFT JOIN private_workspace w ON w.membership_id = m.id
      LEFT JOIN private_document p ON p.id = s.document_id AND p.workspace_id = w.id
                                  AND p.status = 'ACTIVE' AND p.trashed_at IS NULL
      LEFT JOIN private_version pv ON pv.id = s.private_version_id AND pv.document_id = p.id
                                   AND pv.sealed_at IS NOT NULL AND pv.mime_type = 'application/pdf'
      LEFT JOIN company_document d ON d.id = s.company_document_id AND d.organization_id = o.id
                                  AND (d.status = 'ACTIVE' OR p.id IS NOT NULL) AND d.author_id = s.owner_id
      LEFT JOIN working_version v ON v.id = s.working_version_id AND v.document_id = d.id
                                 AND v.sealed_at IS NOT NULL AND v.mime_type = 'application/pdf'
     WHERE s.revoked_at IS NULL AND (s.document_id IS NULL OR p.id IS NOT NULL)
       AND (pv.id IS NOT NULL OR v.id IS NOT NULL)
       AND o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND actor_owns_private_membership(s.recipient_id)
       AND (p_share_id IS NULL OR s.id = p_share_id)
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT 200;
$$;

CREATE OR REPLACE FUNCTION protect_private_item_share()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = arden, pg_temp AS $$
BEGIN
    IF (NEW.id, NEW.organization_id, NEW.document_id, NEW.owner_id, NEW.recipient_id, NEW.created_at,
        NEW.company_document_id, NEW.working_version_id, NEW.shared_title, NEW.private_version_id)
       IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.document_id, OLD.owner_id, OLD.recipient_id, OLD.created_at,
                         OLD.company_document_id, OLD.working_version_id, OLD.shared_title, OLD.private_version_id)
       OR OLD.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'A direct share can only be revoked' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE direct_share DROP COLUMN uploaded_pdf_id;
ALTER TABLE direct_share ADD CONSTRAINT ck_direct_share_source CHECK (
    (company_document_id IS NULL AND document_id IS NOT NULL AND working_version_id IS NULL
        AND ((private_version_id IS NULL AND shared_title IS NULL)
          OR (private_version_id IS NOT NULL AND shared_title IS NOT NULL)))
    OR (company_document_id IS NOT NULL AND working_version_id IS NOT NULL AND shared_title IS NOT NULL
        AND private_version_id IS NULL AND (document_id IS NULL OR document_id = company_document_id)));
CREATE UNIQUE INDEX uq_company_document_share_active
    ON direct_share (company_document_id, recipient_id)
    WHERE revoked_at IS NULL AND company_document_id IS NOT NULL;
DROP TABLE uploaded_pdf;
