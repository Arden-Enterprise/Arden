SET search_path TO arden, public;

-- Read all tenants for the backfill and replace the approved recipient-only executor.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolsuper) THEN
        RAISE EXCEPTION '0103 requires the database operator' USING ERRCODE = '42501';
    END IF;
END;
$$;

-- Original uploads have their own lifetime. Only a backfilled original shares
-- a file with an existing working version, which is sealed before it is referenced.
CREATE TABLE uploaded_pdf (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organization (id),
    owner_id uuid NOT NULL REFERENCES membership (id),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
    file_uri text NOT NULL,
    content_hash text NOT NULL,
    size_bytes integer CHECK (size_bytes > 0),
    legacy_working_version_id uuid REFERENCES working_version (id),
    create_request_id uuid,
    create_request_hash text,
    created_at timestamptz NOT NULL DEFAULT now(),
    removed_at timestamptz,
    UNIQUE (owner_id, create_request_id)
);

CREATE INDEX uploaded_pdf_owner_recent ON uploaded_pdf (organization_id, owner_id, created_at DESC, id DESC)
    WHERE removed_at IS NULL;

-- An old autosave could already have replaced the original bytes. Keep the
-- earliest PDF revision that still exists rather than manufacturing provenance.
WITH oldest_pdfs AS (
    SELECT DISTINCT ON (d.id) d.id AS document_id, d.organization_id, d.author_id,
           d.title, d.created_at, v.id AS version_id, v.file_uri, v.content_hash, v.size_bytes
    FROM company_document d
    JOIN working_version v ON v.document_id = d.id AND v.mime_type = 'application/pdf'
    WHERE d.status = 'ACTIVE' AND d.source_private_version_id IS NULL AND d.source_published_version_id IS NULL
    ORDER BY d.id, v.version_no, v.id
), sealed AS (
    UPDATE working_version v SET sealed_at = now()
    FROM oldest_pdfs p WHERE v.id = p.version_id AND v.sealed_at IS NULL
    RETURNING v.id
)
INSERT INTO uploaded_pdf (id, organization_id, owner_id, name, file_uri, content_hash, size_bytes,
                          legacy_working_version_id, created_at)
SELECT document_id, organization_id, author_id, left(COALESCE(NULLIF(btrim(title), ''), 'Untitled PDF'), 160),
       file_uri, content_hash, NULLIF(size_bytes, 0), version_id, created_at
FROM oldest_pdfs;

ALTER TABLE uploaded_pdf ENABLE ROW LEVEL SECURITY;
ALTER TABLE uploaded_pdf FORCE ROW LEVEL SECURITY;
CREATE POLICY uploaded_pdf_owner_select ON uploaded_pdf FOR SELECT TO arden_runtime
    USING (actor_owns_private_membership(owner_id)
       AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid);
CREATE POLICY uploaded_pdf_owner_insert ON uploaded_pdf FOR INSERT TO arden_runtime
    WITH CHECK (actor_owns_private_membership(owner_id) AND removed_at IS NULL AND legacy_working_version_id IS NULL
       AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid);
CREATE POLICY uploaded_pdf_owner_update ON uploaded_pdf FOR UPDATE TO arden_runtime
    USING (actor_owns_private_membership(owner_id) AND removed_at IS NULL
       AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
    WITH CHECK (actor_owns_private_membership(owner_id)
       AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid);
GRANT SELECT, INSERT ON uploaded_pdf TO arden_runtime;
GRANT UPDATE (name, removed_at) ON uploaded_pdf TO arden_runtime;

ALTER TABLE direct_share ADD COLUMN uploaded_pdf_id uuid REFERENCES uploaded_pdf (id);
ALTER TABLE direct_share DROP CONSTRAINT ck_direct_share_source;
ALTER TABLE direct_share ADD CONSTRAINT ck_direct_share_source CHECK (
    (document_id IS NOT NULL AND company_document_id IS NULL AND uploaded_pdf_id IS NULL
     AND working_version_id IS NULL AND shared_title IS NULL)
    OR (document_id IS NULL AND company_document_id IS NOT NULL AND uploaded_pdf_id IS NULL
        AND working_version_id IS NOT NULL AND shared_title IS NOT NULL)
    OR (document_id IS NULL AND company_document_id IS NULL AND uploaded_pdf_id IS NOT NULL
        AND working_version_id IS NULL AND shared_title IS NOT NULL));

-- A migrated original uses the legacy document id. Preserve old recipient
-- links and exact older bytes while keeping one active grant per recipient.
CREATE UNIQUE INDEX uq_uploaded_pdf_share_active
    ON direct_share (COALESCE(uploaded_pdf_id, company_document_id), recipient_id)
    WHERE revoked_at IS NULL AND (uploaded_pdf_id IS NOT NULL OR company_document_id IS NOT NULL);

CREATE OR REPLACE FUNCTION protect_private_item_share()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = arden, pg_temp AS $$
BEGIN
    IF (NEW.id, NEW.organization_id, NEW.document_id, NEW.owner_id, NEW.recipient_id, NEW.created_at,
        NEW.company_document_id, NEW.working_version_id, NEW.shared_title, NEW.uploaded_pdf_id)
       IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.document_id, OLD.owner_id, OLD.recipient_id, OLD.created_at,
                         OLD.company_document_id, OLD.working_version_id, OLD.shared_title, OLD.uploaded_pdf_id)
       OR OLD.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'A direct share can only be revoked' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

ALTER POLICY private_item_share_owner_insert ON direct_share
WITH CHECK (
    revoked_at IS NULL
    AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
    AND actor_owns_private_membership(owner_id)
    AND direct_sharing_enabled()
    AND EXISTS (SELECT 1 FROM knowledge_reader_directory('', ARRAY[recipient_id]))
    AND (
        EXISTS (SELECT 1 FROM private_document d JOIN private_workspace w ON w.id = d.workspace_id
               WHERE d.id = direct_share.document_id AND w.membership_id = direct_share.owner_id
                 AND d.status = 'ACTIVE' AND d.trashed_at IS NULL)
        OR EXISTS (
            SELECT 1 FROM company_document d JOIN working_version v ON v.document_id = d.id
            WHERE d.id = direct_share.company_document_id AND d.author_id = direct_share.owner_id
              AND d.organization_id = direct_share.organization_id AND d.status = 'ACTIVE'
              AND v.id = direct_share.working_version_id AND v.version_no = d.current_version_no
              AND v.sealed_at IS NOT NULL AND v.mime_type = 'application/pdf'
              AND d.title = direct_share.shared_title
              AND NOT EXISTS (SELECT 1 FROM uploaded_pdf p WHERE p.id = d.id AND p.removed_at IS NOT NULL))
        OR EXISTS (
            SELECT 1 FROM uploaded_pdf p WHERE p.id = direct_share.uploaded_pdf_id
              AND p.organization_id = direct_share.organization_id AND p.owner_id = direct_share.owner_id
              AND p.removed_at IS NULL AND p.name = direct_share.shared_title)
    ));

CREATE OR REPLACE FUNCTION list_shared_company_files(p_share_id uuid)
RETURNS TABLE (draft_id uuid, title text, mime_type text, source_uri text, content_hash text,
               current_version_no integer, owner_membership_id uuid, shared_at timestamptz, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT s.id, s.shared_title, 'application/pdf'::text, CASE WHEN s.uploaded_pdf_id IS NOT NULL THEN p.file_uri ELSE v.file_uri END,
           CASE WHEN s.uploaded_pdf_id IS NOT NULL THEN p.content_hash ELSE v.content_hash END, COALESCE(v.version_no, 1), s.owner_id, s.created_at, s.created_at
      FROM direct_share s
      JOIN organization o ON o.id = s.organization_id AND o.status = 'ACTIVE' AND o.direct_share_enabled
      JOIN membership m ON m.id = s.owner_id AND m.organization_id = o.id AND m.status = 'ACTIVE'
      JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
      LEFT JOIN uploaded_pdf p ON p.id = COALESCE(s.uploaded_pdf_id, s.company_document_id)
                              AND p.organization_id = o.id AND p.owner_id = s.owner_id
      LEFT JOIN company_document d ON d.id = s.company_document_id AND d.organization_id = o.id
                                  AND (d.status = 'ACTIVE' OR p.id IS NOT NULL) AND d.author_id = s.owner_id
      LEFT JOIN working_version v ON v.id = s.working_version_id AND v.document_id = d.id
                                 AND v.sealed_at IS NOT NULL AND v.mime_type = 'application/pdf'
     WHERE s.revoked_at IS NULL AND p.removed_at IS NULL
       AND ((s.uploaded_pdf_id IS NOT NULL AND p.id IS NOT NULL) OR v.id IS NOT NULL)
       AND o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND actor_owns_private_membership(s.recipient_id)
       AND (p_share_id IS NULL OR s.id = p_share_id)
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT 200;
$$;
