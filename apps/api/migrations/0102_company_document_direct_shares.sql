SET search_path TO arden, public;

-- Private shares follow the saved item. Release Document shares keep a sealed PDF and its title.
ALTER TABLE working_version ADD CONSTRAINT uq_working_version_document_id UNIQUE (document_id, id);
ALTER TABLE direct_share
    ALTER COLUMN document_id DROP NOT NULL,
    ADD COLUMN company_document_id uuid REFERENCES company_document (id),
    ADD COLUMN working_version_id uuid,
    ADD COLUMN shared_title text,
    ADD CONSTRAINT fk_direct_share_working_version FOREIGN KEY (company_document_id, working_version_id)
        REFERENCES working_version (document_id, id),
    ADD CONSTRAINT ck_direct_share_source CHECK (
        (document_id IS NOT NULL AND company_document_id IS NULL AND working_version_id IS NULL AND shared_title IS NULL)
        OR (document_id IS NULL AND company_document_id IS NOT NULL AND working_version_id IS NOT NULL AND shared_title IS NOT NULL));

CREATE UNIQUE INDEX uq_company_document_share_active
    ON direct_share (company_document_id, recipient_id)
    WHERE revoked_at IS NULL AND company_document_id IS NOT NULL;

CREATE OR REPLACE FUNCTION protect_private_item_share()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = arden, pg_temp AS $$
BEGIN
    IF (NEW.id, NEW.organization_id, NEW.document_id, NEW.owner_id, NEW.recipient_id, NEW.created_at,
        NEW.company_document_id, NEW.working_version_id, NEW.shared_title)
       IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.document_id, OLD.owner_id, OLD.recipient_id, OLD.created_at,
                         OLD.company_document_id, OLD.working_version_id, OLD.shared_title)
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
              AND d.title = direct_share.shared_title)
    ));

-- Only the current recipient can resolve a grant to a file. Company document and working version
-- RLS remain author-scoped for all normal authoring and review queries.
CREATE FUNCTION list_shared_company_files(p_share_id uuid)
RETURNS TABLE (draft_id uuid, title text, mime_type text, source_uri text, content_hash text,
               current_version_no integer, owner_membership_id uuid, shared_at timestamptz, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = arden, pg_temp AS $$
    SELECT s.id, s.shared_title, v.mime_type, v.file_uri, v.content_hash, v.version_no, s.owner_id, s.created_at, s.created_at
      FROM direct_share s
      JOIN organization o ON o.id = s.organization_id AND o.status = 'ACTIVE' AND o.direct_share_enabled
      JOIN company_document d ON d.id = s.company_document_id AND d.organization_id = o.id
                             AND d.status = 'ACTIVE' AND d.author_id = s.owner_id
      JOIN working_version v ON v.id = s.working_version_id AND v.document_id = d.id
                            AND v.sealed_at IS NOT NULL AND v.mime_type = 'application/pdf'
      JOIN membership m ON m.id = s.owner_id AND m.organization_id = o.id AND m.status = 'ACTIVE'
      JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
     WHERE s.revoked_at IS NULL
       AND o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND actor_owns_private_membership(s.recipient_id)
       AND (p_share_id IS NULL OR s.id = p_share_id)
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT 200;
$$;
REVOKE ALL ON FUNCTION list_shared_company_files(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION list_shared_company_files(uuid) TO arden_runtime;

COMMENT ON COLUMN working_version.sealed_at IS
    'Set when the version is submitted for review or its PDF is directly shared; sealed versions are immutable';
