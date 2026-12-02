SET search_path TO arden, public;

-- Decision 0044 (aligned with 0011, 0014, 0022, 0024, 0032, 0036, 0040, 0041, 0042, 0043, 0045, 0046):
--   1. Preserve 54-table baseline (0 new tables). Add single-editor update lock columns
--      (active_editor_id, active_editor_updated_at) to company_document plus explicit UPDATE grants
--      and the ADR 0046 600-character metadata->>'summary' guard on company_document/review_submission.
--   2. Keep unpublished initial drafts Original-author-private (ADR 0014). On active, unexpired
--      published documents, unlock updates, Publishing -> Department visibility, and contributor
--      Monitor access strictly when the caller is an active Owner Department member (primary or
--      secondary, or Root) AND currently authorized under Target Readers (actor_can_maintain_published_document).
--   3. Enforce sticky owner_department_id after first publication (guarded in trigger under arden_runtime)
--      with audited explicit transfer_document_owner_department (IAM_DOCUMENT_GOVERNANCE or Root,
--      refused during PENDING_REVIEW / PREPARING).
--   4. Implement discard_update_draft as an atomic reset compatible with 0093/0101 immutability triggers
--      (active editor, IAM_DOCUMENT_GOVERNANCE discard-only, Root, or any eligible Owner Department
--      member when the lock is >24h stale, inactive, or departed).
--   5. Align governance_current_publication, renewal_author_window, decide_on_behalf_renewal,
--      renewal_author_read, list_graph_monitor_documents, and create_publication_change_request
--      (READER_CHANGE / WITHDRAWAL) with current published_version.author_id & owner_department_id;
--      harden protect_published_version_content() on author_id immutability.
--   6. Add reviewed SECURITY DEFINER list_document_provenance(uuid[]) returning Original author,
--      ordered distinct contributors (null memberId/displayName for departed, 'Root' for Root,
--      zero reviewer/approver identities), per-version authors, authorized active editor state,
--      and canUpdate.
--
-- Operator-class migration: apply as the trusted superuser (like 0108-0112). Adds 9 reviewed
-- SECURITY DEFINER routines registered in deploy/release/security-definer-owner-repair.sql.

-- 1. Single-editor lock columns and ADR 0046 summary length guard (0 new tables).
ALTER TABLE company_document
    ADD COLUMN active_editor_id uuid,
    ADD COLUMN active_editor_updated_at timestamptz,
    ADD CONSTRAINT fk_company_document_active_editor
        FOREIGN KEY (active_editor_id, organization_id) REFERENCES membership (id, organization_id),
    ADD CONSTRAINT ck_company_document_active_editor_pair
        CHECK ((active_editor_id IS NULL) = (active_editor_updated_at IS NULL)),
    ADD CONSTRAINT ck_company_document_metadata_summary_len
        CHECK (
            metadata IS NULL
            OR NOT (metadata ? 'summary')
            OR jsonb_typeof(metadata -> 'summary') = 'null'
            OR (jsonb_typeof(metadata -> 'summary') = 'string'
                AND char_length(btrim(metadata ->> 'summary')) <= 600)
        );

ALTER TABLE review_submission
    ADD CONSTRAINT ck_review_submission_metadata_summary_len
        CHECK (
            metadata IS NULL
            OR NOT (metadata ? 'summary')
            OR jsonb_typeof(metadata -> 'summary') = 'null'
            OR (jsonb_typeof(metadata -> 'summary') = 'string'
                AND char_length(btrim(metadata ->> 'summary')) <= 600)
        );

CREATE INDEX ix_company_document_active_editor
    ON company_document (organization_id, owner_department_id)
    WHERE status = 'ACTIVE' AND active_editor_id IS NOT NULL;

GRANT UPDATE (active_editor_id, active_editor_updated_at) ON company_document TO arden_runtime;

-- 2. Harden published_version.author_id immutability (ADR 0044 Decision #6).
CREATE OR REPLACE FUNCTION arden.protect_published_version_content()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'published_version is immutable: DELETE is not allowed'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.review_submission_id IS DISTINCT FROM OLD.review_submission_id
       OR NEW.knowledge_base_id IS DISTINCT FROM OLD.knowledge_base_id
       OR NEW.published_by_id IS DISTINCT FROM OLD.published_by_id
       OR NEW.author_id IS DISTINCT FROM OLD.author_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.version_no IS DISTINCT FROM OLD.version_no
       OR NEW.file_uri IS DISTINCT FROM OLD.file_uri
       OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
       OR NEW.published_at IS DISTINCT FROM OLD.published_at THEN
        RAISE EXCEPTION 'Published content and provenance are immutable; create a new version instead'
            USING ERRCODE = '55000';
    END IF;

    -- index_status and owner_department_id (via explicit audited transfer) remain updatable.
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION arden.protect_flow2_published_metadata()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF OLD.document_id IS NOT NULL AND (
        (NEW.document_id, NEW.classification, NEW.valid_from, NEW.valid_until)
        IS DISTINCT FROM
        (OLD.document_id, OLD.classification, OLD.valid_from, OLD.valid_until)
        OR (
            NEW.owner_department_id IS DISTINCT FROM OLD.owner_department_id
            AND (
                current_user = 'arden_runtime'
                OR current_setting('arden.transfer_owner_department_active', true) IS DISTINCT FROM 'on'
            )
        )
    ) THEN
        RAISE EXCEPTION 'Published governance metadata is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$function$;

-- 3. Align governance_current_publication view onto current published_version author & owner_department_id.
-- Preserves exact 16 column names/types/order from 0037.
CREATE OR REPLACE VIEW arden.governance_current_publication WITH (security_barrier, security_invoker = true) AS
SELECT cp.document_id AS shared_draft_id,
       cp.organization_id,
       pv.id AS published_version_id,
       pv.title,
       pv.file_uri AS content_uri,
       pv.content_hash,
       pv.published_at,
       s.id AS submission_id,
       s.mime_type,
       s.snapshot_version_no,
       s.metadata ->> 'version' AS version_label,
       COALESCE(pv.author_id, s.submitted_by_id, d.author_id) AS submitted_by_membership_id,
       COALESCE(pv.owner_department_id, s.owner_department_id) AS responsible_department_id,
       COALESCE(rs.mode, CASE cp.target_scope WHEN 'ORGANIZATION' THEN 'ORGANIZATION' ELSE 'DEPARTMENT' END)
           AS reader_mode,
       COALESCE(rs.department_id, cp.target_department_id) AS reader_department_id,
       cp.reader_policy_id AS reader_selection_id
  FROM current_publication cp
  JOIN company_document d ON d.id = cp.document_id AND d.organization_id = cp.organization_id
  JOIN published_version pv ON pv.id = cp.published_version_id
  LEFT JOIN review_submission s ON s.id = pv.review_submission_id
  LEFT JOIN reader_policy rs ON rs.id = cp.reader_policy_id;
REVOKE ALL ON arden.governance_current_publication FROM PUBLIC;

-- 4. Target-Readers-gated department maintenance predicate (ADR 0044 Decision #2).
-- SECURITY DEFINER avoids RLS recursion when invoked from company_document / working_version policies.
CREATE OR REPLACE FUNCTION arden.actor_can_maintain_published_document(p_document_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_document_id IS NOT NULL AND EXISTS (
        SELECT 1
          FROM company_document d
          JOIN current_publication cp
            ON cp.document_id = d.id
           AND cp.organization_id = d.organization_id
          JOIN published_version pv
            ON pv.id = cp.published_version_id
           AND pv.document_id = d.id
          JOIN review_submission s
            ON s.id = pv.review_submission_id
           AND s.organization_id = d.organization_id
          JOIN organization o
            ON o.id = d.organization_id
           AND o.status = 'ACTIVE'
          JOIN membership om
            ON om.organization_id = d.organization_id
           AND om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
           AND om.status = 'ACTIVE'
          JOIN account ua
            ON ua.id = om.account_id
           AND ua.status = 'ACTIVE'
         WHERE d.id = p_document_id
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND d.status = 'ACTIVE'
           AND d.source_published_version_id IS NULL
           AND cp.valid_from <= now()
           AND (cp.valid_until IS NULL OR cp.valid_until > now())
           AND pv.published_at <= now()
           AND s.publication_state = 'ACTIVE'
           AND COALESCE(
               publication_expiration_date(pv.id, pv.metadata) < (now() AT TIME ZONE 'UTC')::date,
               false
           ) = false
           AND (
               iam_membership_has_permission(om.id, d.organization_id, 'ROOT')
               OR (
                   d.owner_department_id IS NOT NULL
                   AND EXISTS (
                       SELECT 1 FROM department dep
                        WHERE dep.id = d.owner_department_id
                          AND dep.organization_id = d.organization_id
                          AND dep.status = 'ACTIVE'
                   )
                   AND EXISTS (
                       SELECT 1 FROM department_membership dm
                        WHERE dm.membership_id = om.id
                          AND dm.department_id = d.owner_department_id
                          AND dm.status = 'ACTIVE'
                   )
                   AND (
                       actor_in_reader_selection(COALESCE(cp.reader_policy_id, pv.reader_policy_id))
                       OR (
                           -- An active Owner Department Original author who authored the current
                           -- published version themselves (with no unseen teammate update draft)
                           -- retains maintenance access to their own document even when Target Readers
                           -- excludes them; teammates and transferred-out authors never bypass.
                           d.author_id = om.id
                           AND COALESCE(pv.author_id, d.author_id) = om.id
                           AND (d.active_editor_id IS NULL OR d.active_editor_id = om.id)
                       )
                   )
               )
           )
    );
$function$;
REVOKE ALL ON FUNCTION arden.actor_can_maintain_published_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.actor_can_maintain_published_document(uuid) TO arden_runtime;

-- Original-author private draft predicate:
--   * Never-published initial drafts remain strictly Original-author-private (ADR 0014).
--   * Withdrawn documents (publication history exists, no current_publication) may be reopened only
--     by the Original author when they still belong to the Owner Department (or are Root) and no
--     teammate ever published a version or holds an active edit.
--   * Expired publications (current_publication still exists) NEVER fall back to private initial-draft
--     access, preventing transferred-out or Target-Readers-excluded authors from reading newer drafts.
CREATE OR REPLACE FUNCTION arden.actor_can_access_unpublished_draft(
    p_document_id uuid,
    p_author_id uuid,
    p_owner_department_id uuid,
    p_active_editor_id uuid
)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_document_id IS NOT NULL
       AND p_author_id IS NOT NULL
       AND actor_owns_private_membership(p_author_id)
       AND (
           NOT EXISTS (
               SELECT 1
                 FROM published_version pv
                 JOIN review_submission rs ON rs.id = pv.review_submission_id
                WHERE pv.document_id = p_document_id
                  AND rs.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           )
           OR (
               NOT EXISTS (
                   SELECT 1
                     FROM current_publication cp
                    WHERE cp.document_id = p_document_id
                      AND cp.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
               )
               AND (p_active_editor_id IS NULL OR p_active_editor_id = p_author_id)
               AND NOT EXISTS (
                   SELECT 1
                     FROM published_version pv
                     JOIN review_submission rs ON rs.id = pv.review_submission_id
                    WHERE pv.document_id = p_document_id
                      AND rs.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                      AND COALESCE(pv.author_id, p_author_id) <> p_author_id
               )
               AND (
                   iam_membership_has_permission(
                       p_author_id,
                       NULLIF(current_setting('arden.organization_id', true), '')::uuid,
                       'ROOT'
                   )
                   OR (
                       p_owner_department_id IS NOT NULL
                       AND EXISTS (
                           SELECT 1 FROM department dep
                            WHERE dep.id = p_owner_department_id
                              AND dep.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                              AND dep.status = 'ACTIVE'
                       )
                       AND EXISTS (
                           SELECT 1 FROM department_membership dm
                            WHERE dm.membership_id = p_author_id
                              AND dm.department_id = p_owner_department_id
                              AND dm.status = 'ACTIVE'
                       )
                   )
               )
           )
       );
$function$;
REVOKE ALL ON FUNCTION arden.actor_can_access_unpublished_draft(uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.actor_can_access_unpublished_draft(uuid, uuid, uuid, uuid) TO arden_runtime;

-- Narrowly scoped lookup so the author of the target published version can read and decide an
-- on-behalf renewal under FORCE RLS even when the publication has expired and draft access is closed.
CREATE OR REPLACE FUNCTION arden.actor_is_renewal_target_author(
    p_document_id uuid,
    p_target_published_version_id uuid
)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_document_id IS NOT NULL AND EXISTS (
        SELECT 1
          FROM company_document d
          LEFT JOIN published_version pv
            ON pv.id = p_target_published_version_id
           AND pv.document_id = d.id
         WHERE d.id = p_document_id
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND actor_owns_private_membership(COALESCE(pv.author_id, d.author_id))
    );
$function$;
REVOKE ALL ON FUNCTION arden.actor_is_renewal_target_author(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.actor_is_renewal_target_author(uuid, uuid) TO arden_runtime;

-- 5. Update Flow 2 RLS policies for Target-Readers-gated department maintenance & lock enforcement.
-- On published documents (active or expired), Target Readers + Owner Department (or Root) strictly governs
-- access; expired publications never fall back to private Original-author draft access.
ALTER POLICY shared_draft_author_read ON company_document
    USING (
        source_published_version_id IS NULL
        AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND (
            actor_can_maintain_published_document(id)
            OR actor_can_access_unpublished_draft(id, author_id, owner_department_id, active_editor_id)
        )
    );

ALTER POLICY shared_draft_author_update ON company_document
    USING (
        status = 'ACTIVE'
        AND source_published_version_id IS NULL
        AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND (
            actor_can_maintain_published_document(id)
            OR actor_can_access_unpublished_draft(id, author_id, owner_department_id, active_editor_id)
        )
    )
    WITH CHECK (
        source_published_version_id IS NULL
        AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND (
            (status = 'ACTIVE' AND actor_can_maintain_published_document(id))
            OR (status IN ('ACTIVE', 'ARCHIVED') AND actor_can_access_unpublished_draft(id, author_id, owner_department_id, active_editor_id))
        )
    );

ALTER POLICY shared_draft_version_author_insert ON working_version
    WITH CHECK (EXISTS (
        SELECT 1 FROM company_document d
         WHERE d.id = working_version.document_id
           AND d.status = 'ACTIVE'
           AND d.current_version_no = working_version.version_no - 1
           AND working_version.version_no > 0
           AND (d.active_editor_id IS NULL OR actor_owns_private_membership(d.active_editor_id))
    ));

ALTER POLICY flow2_working_version_author_update ON working_version
    USING (EXISTS (
        SELECT 1 FROM company_document d
         WHERE d.id = working_version.document_id
           AND d.status = 'ACTIVE'
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND (
               actor_can_maintain_published_document(d.id)
               OR actor_can_access_unpublished_draft(d.id, d.author_id, d.owner_department_id, d.active_editor_id)
           )
           AND (d.active_editor_id IS NULL OR actor_owns_private_membership(d.active_editor_id))
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM company_document d
         WHERE d.id = working_version.document_id
           AND d.status = 'ACTIVE'
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
           AND (
               actor_can_maintain_published_document(d.id)
               OR actor_can_access_unpublished_draft(d.id, d.author_id, d.owner_department_id, d.active_editor_id)
           )
           AND (d.active_editor_id IS NULL OR actor_owns_private_membership(d.active_editor_id))
    ));

-- Enforce single-editor lock and sticky owner_department_id for runtime updates on company_document.
CREATE OR REPLACE FUNCTION arden.protect_company_document_maintenance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    -- Trusted SECURITY DEFINER routines (discard_update_draft, transfer_document_owner_department)
    -- execute as postgres and enforce their own audited invariants.
    IF current_user <> 'arden_runtime' THEN
        RETURN NEW;
    END IF;

    IF OLD.active_editor_id IS NOT NULL AND NOT actor_owns_private_membership(OLD.active_editor_id) THEN
        RAISE EXCEPTION 'Another teammate is currently editing an update draft for this document'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.active_editor_id IS NOT NULL AND NOT actor_owns_private_membership(NEW.active_editor_id) THEN
        RAISE EXCEPTION 'Active editor must match the acting member'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.owner_department_id IS DISTINCT FROM OLD.owner_department_id
       AND (
           actor_can_maintain_published_document(OLD.id)
           OR EXISTS (
               SELECT 1 FROM review_submission s
                WHERE s.document_id = OLD.id
                  AND s.publication_state IN ('PREPARING', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN')
           )
       ) THEN
        RAISE EXCEPTION 'Owner department of a published document can only change through explicit transfer'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION arden.protect_company_document_maintenance() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_company_document_maintenance ON company_document;
CREATE TRIGGER trg_protect_company_document_maintenance
BEFORE UPDATE ON company_document
FOR EACH ROW EXECUTE FUNCTION arden.protect_company_document_maintenance();

-- Align renewal_author_read with current published_version.author_id (ADR 0044 Decision #5),
-- using a narrowly authorized lookup that still succeeds after the publication expires.
ALTER POLICY renewal_author_read ON review_submission
    USING (
        request_type = 'RENEWAL'
        AND on_behalf_of_author
        AND organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
        AND actor_is_renewal_target_author(document_id, target_published_version_id)
    );

-- 6. Align validate_shared_submission with ADR 0044 Decisions #1, #2, #4, #5.
CREATE OR REPLACE FUNCTION arden.validate_shared_submission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    source_org uuid;
    submitter_org uuid;
    department_org uuid;
    source_row record;
    published_row record;
    renewal_row record;
    author_active boolean;
    has_published boolean;
    actor_membership uuid;
BEGIN
    SELECT organization_id INTO STRICT submitter_org FROM membership
     WHERE id = NEW.submitted_by_id;

    -- Decision 0032 + 0044: renewals key off current published_version author (via governance_current_publication).
    IF NEW.request_type = 'RENEWAL' THEN
        SELECT g.*, publication_expiration_date(g.published_version_id, pv.metadata) AS expires_on,
               d.status AS draft_status
          INTO renewal_row
          FROM governance_current_publication g
          JOIN published_version pv ON pv.id = g.published_version_id
          JOIN company_document d ON d.id = g.shared_draft_id
         WHERE g.shared_draft_id = NEW.document_id AND g.organization_id = NEW.organization_id
           AND g.published_version_id = NEW.target_published_version_id;
        IF NOT FOUND OR renewal_row.draft_status <> 'ACTIVE'
            OR submitter_org IS DISTINCT FROM NEW.organization_id
            OR renewal_row.submission_id IS NULL
            OR NOT EXISTS (SELECT 1 FROM review_submission released
                 WHERE released.id = renewal_row.submission_id
                   AND released.working_version_id IS NOT DISTINCT FROM NEW.working_version_id
                   AND released.content_hash IS NOT DISTINCT FROM NEW.content_hash
                   AND released.snapshot_version_no IS NOT DISTINCT FROM NEW.snapshot_version_no) THEN
            RAISE EXCEPTION 'A renewal request must name the current publication' USING ERRCODE = '23514';
        END IF;
        IF renewal_row.expires_on IS NULL THEN
            RAISE EXCEPTION 'This publication has no expiry to renew' USING ERRCODE = '23514';
        END IF;
        IF NEW.renewal_valid_until IS NOT NULL
           AND NEW.renewal_valid_until <= (now() AT TIME ZONE 'UTC')::date THEN
            RAISE EXCEPTION 'A renewal must end after today or have no expiry' USING ERRCODE = '23514';
        END IF;
        IF EXISTS (SELECT 1 FROM review_submission other WHERE other.document_id = NEW.document_id
                     AND other.request_type = 'RENEWAL' AND other.status = 'PENDING_REVIEW'
                     AND other.id <> NEW.id) THEN
            RAISE EXCEPTION 'A renewal request is already waiting for review' USING ERRCODE = '23505';
        END IF;
        author_active := EXISTS (SELECT 1 FROM membership om
            JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
            WHERE om.id = renewal_row.submitted_by_membership_id AND om.status = 'ACTIVE');
        IF NEW.submitted_by_id = renewal_row.submitted_by_membership_id THEN
            IF NEW.on_behalf_of_author THEN
                RAISE EXCEPTION 'The author renews in their own name' USING ERRCODE = '23514';
            END IF;
        ELSIF NOT NEW.on_behalf_of_author
            OR NOT (governance_is_org_admin(NEW.submitted_by_id, NEW.organization_id)
                 OR iam_membership_has_permission(NEW.submitted_by_id, NEW.organization_id, 'ROOT')
                 OR governance_is_responsible_reviewer(NEW.submitted_by_id, NEW.organization_id,
                        renewal_row.responsible_department_id, renewal_row.reader_mode))
            OR NOT EXISTS (SELECT 1 FROM membership om
                 JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
                 WHERE om.id = NEW.submitted_by_id AND om.status = 'ACTIVE')
            OR (author_active AND renewal_row.expires_on > (now() AT TIME ZONE 'UTC')::date + 7) THEN
            RAISE EXCEPTION 'Renewal on behalf of the author is not available' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    -- Decision 0044 Decision #5: READER_CHANGE and WITHDRAWAL eligibility.
    IF NEW.request_type <> 'CONTENT' THEN
        SELECT s.working_version_id AS shared_draft_version_id,
               s.content_hash,
               s.snapshot_version_no,
               d.author_id AS original_author_id,
               d.owner_department_id AS document_owner_department_id,
               COALESCE(pv.owner_department_id, d.owner_department_id) AS current_owner_department_id,
               COALESCE(cp.reader_policy_id, pv.reader_policy_id) AS current_reader_policy_id,
               COALESCE(publication_expiration_date(pv.id, pv.metadata) < (now() AT TIME ZONE 'UTC')::date, false) AS is_expired,
               d.organization_id,
               d.status
          INTO published_row
          FROM current_publication cp
          JOIN published_version pv ON pv.id = cp.published_version_id
          JOIN review_submission s ON s.id = pv.review_submission_id
          JOIN company_document d ON d.id = cp.document_id
         WHERE cp.document_id = NEW.document_id
           AND cp.published_version_id = NEW.target_published_version_id;
        IF NOT FOUND
            OR published_row.status <> 'ACTIVE'
            OR published_row.organization_id IS DISTINCT FROM NEW.organization_id
            OR published_row.organization_id IS DISTINCT FROM submitter_org
            OR published_row.shared_draft_version_id IS DISTINCT FROM NEW.working_version_id
            OR published_row.content_hash IS DISTINCT FROM NEW.content_hash
            OR published_row.snapshot_version_no IS DISTINCT FROM NEW.snapshot_version_no
            OR NOT renewal_member_active(NEW.submitted_by_id) THEN
            RAISE EXCEPTION 'A change request must come from an authorized member and name the current publication'
                USING ERRCODE = '23514';
        END IF;

        IF NEW.request_type = 'READER_CHANGE' THEN
            IF NOT (
                iam_membership_has_permission(NEW.submitted_by_id, NEW.organization_id, 'ROOT')
                OR governance_is_org_admin(NEW.submitted_by_id, NEW.organization_id)
                OR (
                    NEW.submitted_by_id = published_row.original_author_id
                    AND NOT published_row.is_expired
                    AND (
                        published_row.current_reader_policy_id IS NULL
                        OR actor_in_reader_selection(published_row.current_reader_policy_id)
                    )
                )
                OR (
                    NOT published_row.is_expired
                    AND published_row.document_owner_department_id IS NOT NULL
                    AND EXISTS (
                        SELECT 1 FROM department dep
                         WHERE dep.id = published_row.document_owner_department_id
                           AND dep.organization_id = NEW.organization_id
                           AND dep.status = 'ACTIVE'
                    )
                    AND EXISTS (
                        SELECT 1 FROM department_membership dm
                         WHERE dm.membership_id = NEW.submitted_by_id
                           AND dm.department_id = published_row.document_owner_department_id
                           AND dm.status = 'ACTIVE'
                    )
                    AND actor_in_reader_selection(published_row.current_reader_policy_id)
                )
            ) THEN
                RAISE EXCEPTION 'A reader-change request requires author, Owner Department reader, or document governance authority'
                    USING ERRCODE = '23514';
            END IF;
        ELSIF NEW.request_type = 'WITHDRAWAL' THEN
            IF NOT (
                NEW.submitted_by_id = published_row.original_author_id
                OR iam_membership_has_permission(NEW.submitted_by_id, NEW.organization_id, 'ROOT')
                OR governance_is_org_admin(NEW.submitted_by_id, NEW.organization_id)
            ) THEN
                RAISE EXCEPTION 'A withdrawal request requires Original author, document governance, or Root authority'
                    USING ERRCODE = '23514';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    -- CONTENT submission validation (ADR 0044 Decisions #1, #2, #4).
    IF NEW.working_version_id IS NOT NULL THEN
        SELECT d.id AS shared_draft_id,
               d.organization_id,
               d.author_id AS author_membership_id,
               d.active_editor_id,
               d.status,
               d.owner_department_id AS responsible_department_id,
               d.title,
               d.classification,
               d.reader_policy_id AS draft_selection_id,
               d.current_version_no,
               v.version_no,
               v.file_uri AS content_uri,
               v.mime_type,
               v.content_hash
          INTO STRICT source_row
          FROM working_version v JOIN company_document d ON d.id = v.document_id
         WHERE v.id = NEW.working_version_id;

        has_published := EXISTS (
            SELECT 1 FROM published_version pv WHERE pv.document_id = source_row.shared_draft_id
        );
        actor_membership := governance_actor_membership(NEW.organization_id);

        IF source_row.status <> 'ACTIVE'
            OR source_row.shared_draft_id IS DISTINCT FROM NEW.document_id
            OR source_row.organization_id IS DISTINCT FROM submitter_org
            OR source_row.organization_id IS DISTINCT FROM NEW.organization_id
            OR (source_row.active_editor_id IS NOT NULL AND source_row.active_editor_id IS DISTINCT FROM NEW.submitted_by_id)
            OR (NOT has_published AND source_row.author_membership_id IS DISTINCT FROM NEW.submitted_by_id)
            OR (has_published AND NOT (
                actor_membership = NEW.submitted_by_id
                AND (
                    actor_can_maintain_published_document(source_row.shared_draft_id)
                    OR actor_can_access_unpublished_draft(
                        source_row.shared_draft_id,
                        source_row.author_membership_id,
                        source_row.responsible_department_id,
                        source_row.active_editor_id
                    )
                )
            ))
            OR source_row.current_version_no IS DISTINCT FROM source_row.version_no
            OR source_row.version_no IS DISTINCT FROM NEW.snapshot_version_no
            OR source_row.responsible_department_id IS DISTINCT FROM NEW.owner_department_id
            OR source_row.title IS DISTINCT FROM NEW.title
            OR source_row.classification IS DISTINCT FROM NEW.classification
            OR source_row.content_uri IS DISTINCT FROM NEW.file_uri
            OR source_row.mime_type IS DISTINCT FROM NEW.mime_type
            OR source_row.content_hash IS DISTINCT FROM NEW.content_hash
            OR source_row.draft_selection_id IS DISTINCT FROM NEW.proposed_reader_policy_id
            OR NEW.target_department_id IS DISTINCT FROM (CASE WHEN NEW.target_scope = 'DEPARTMENT'
                THEN source_row.responsible_department_id END) THEN
            RAISE EXCEPTION 'Submission must freeze an authorized current shared draft snapshot'
                USING ERRCODE = '23514';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM reader_policy rs
             WHERE rs.id = NEW.proposed_reader_policy_id
               AND rs.organization_id = NEW.organization_id
               AND (rs.mode = 'ORGANIZATION') = (NEW.target_scope = 'ORGANIZATION')
        ) THEN
            RAISE EXCEPTION 'Review scope must match the proposed readers' USING ERRCODE = '23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM department d
            WHERE d.id = NEW.owner_department_id
              AND d.organization_id = NEW.organization_id AND d.status = 'ACTIVE') THEN
            RAISE EXCEPTION 'Responsible department is not active' USING ERRCODE = '23514';
        END IF;
    ELSE
        SELECT owner_membership.organization_id INTO STRICT source_org
          FROM private_version v
          JOIN private_document d ON d.id = v.document_id
          JOIN private_workspace w ON w.id = d.workspace_id
          JOIN membership owner_membership ON owner_membership.id = w.membership_id
         WHERE v.id = NEW.private_version_id;
        IF source_org <> submitter_org THEN
            RAISE EXCEPTION 'Submission cannot cross organization boundaries' USING ERRCODE = '23514';
        END IF;
    END IF;
    IF NEW.target_department_id IS NOT NULL THEN
        SELECT organization_id INTO STRICT department_org FROM department WHERE id = NEW.target_department_id;
        IF department_org <> submitter_org THEN
            RAISE EXCEPTION 'Target department belongs to another organization' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

-- 7. Align renewal_author_window and decide_on_behalf_renewal onto current published_version.author_id.
CREATE OR REPLACE FUNCTION arden.renewal_author_window(p_submission_id uuid)
 RETURNS TABLE(author_membership_id uuid, author_active boolean, window_until timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT COALESCE(pv.author_id, d.author_id) AS author_membership_id,
           renewal_member_active(COALESCE(pv.author_id, d.author_id)),
           s.author_response_deadline AS author_decides_until
      FROM review_submission s
      JOIN company_document d ON d.id = s.document_id
      LEFT JOIN published_version pv ON pv.id = s.target_published_version_id
     WHERE s.id = p_submission_id AND s.request_type = 'RENEWAL' AND s.on_behalf_of_author
$function$;

CREATE OR REPLACE FUNCTION arden.decide_on_behalf_renewal(
    p_submission_id uuid,
    p_decision text,
    p_snapshot_version_id uuid,
    p_content_hash text,
    p_comment text,
    p_request_id uuid
)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
    request review_submission%ROWTYPE;
    previous review_decision%ROWTYPE;
    decided uuid := gen_random_uuid();
    note text := NULLIF(btrim(COALESCE(p_comment, '')), '');
BEGIN
    IF actor IS NULL OR p_decision NOT IN ('APPROVED', 'REJECTED') OR p_request_id IS NULL THEN
        RETURN 'NOT_APPLICABLE';
    END IF;
    SELECT s.* INTO request
      FROM review_submission s
      JOIN company_document d ON d.id = s.document_id
      LEFT JOIN published_version pv ON pv.id = s.target_published_version_id
     WHERE s.id = p_submission_id
       AND s.organization_id = org
       AND s.request_type = 'RENEWAL'
       AND s.on_behalf_of_author
       AND COALESCE(pv.author_id, d.author_id) = actor
     FOR UPDATE OF s;
    IF NOT FOUND THEN RETURN 'NOT_APPLICABLE'; END IF;
    SELECT rd.* INTO previous FROM review_decision rd
     WHERE rd.reviewer_id = actor AND rd.decision_request_id = p_request_id AND rd.is_snapshot_review;
    IF FOUND THEN
        RETURN CASE WHEN previous.review_submission_id = p_submission_id AND previous.decision = p_decision
            THEN 'REPLAYED' ELSE 'CONFLICT' END;
    END IF;
    IF request.status <> 'PENDING_REVIEW'
       OR request.working_version_id IS DISTINCT FROM p_snapshot_version_id
       OR request.content_hash IS DISTINCT FROM p_content_hash THEN
        RETURN 'CONFLICT';
    END IF;
    IF p_decision = 'REJECTED' AND note IS NULL THEN RETURN 'COMMENT_REQUIRED'; END IF;
    IF note IS NOT NULL AND char_length(note) > 2000 THEN RETURN 'CONFLICT'; END IF;
    INSERT INTO review_decision (id, review_submission_id, reviewer_id, decision, comment, is_snapshot_review,
        decision_request_id, working_version_id, content_hash)
    VALUES (decided, p_submission_id, actor, p_decision, note, true, p_request_id,
        request.working_version_id, request.content_hash);
    INSERT INTO audit_event (organization_id, actor_id, review_decision_id, event_type, outcome, details)
    VALUES (org, actor, decided, 'KNOWLEDGE_REVIEW_DECIDED', 'SUCCESS', jsonb_build_object(
        'submissionId', p_submission_id, 'snapshotVersionId', request.working_version_id, 'decision', p_decision,
        'requestType', 'RENEWAL', 'publishedVersionId', request.target_published_version_id,
        'decidedAs', 'AUTHOR', 'selfApproved', false, 'requestId', p_request_id));
    RETURN 'DECIDED';
END;
$function$;

-- Align on-behalf renewal decision triggers & target-state lookup with current published_version.author_id
-- so a teammate who authored the latest version can decide on-behalf renewals even after expiry.
CREATE OR REPLACE FUNCTION arden.enforce_flow2_review_outcome()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE submission_row record; publication_count integer;
BEGIN
    IF NOT NEW.is_snapshot_review THEN RETURN NEW; END IF;
    SELECT status, publication_state, organization_id, owner_department_id AS responsible_department_id,
           classification, target_scope AS target_scope_type, review_rule, request_type
      INTO STRICT submission_row FROM review_submission WHERE id = NEW.review_submission_id;
    IF submission_row.status IS DISTINCT FROM NEW.decision THEN
        RAISE EXCEPTION 'Review decision and submission status diverged' USING ERRCODE = '23514';
    END IF;
    -- Decision 0032 + 0044: the active target-version author decides an on-behalf renewal without a reviewer grant.
    -- Because this constraint trigger is DEFERRABLE INITIALLY DEFERRED, it runs at COMMIT under arden_runtime;
    -- use actor_is_renewal_target_author so an expired latest version authored by a teammate still validates.
    IF COALESCE(current_setting('arden.org_admin', true), 'false') <> 'true'
       AND NOT EXISTS (
           SELECT 1
             FROM review_submission rs
            WHERE rs.id = NEW.review_submission_id
              AND rs.request_type = 'RENEWAL'
              AND rs.on_behalf_of_author
              AND (
                  (
                      actor_owns_private_membership(NEW.reviewer_id)
                      AND actor_is_renewal_target_author(rs.document_id, rs.target_published_version_id)
                  )
                  OR EXISTS (
                      SELECT 1
                        FROM company_document d
                        LEFT JOIN published_version pv
                          ON pv.id = rs.target_published_version_id
                         AND pv.document_id = d.id
                       WHERE d.id = rs.document_id
                         AND COALESCE(pv.author_id, d.author_id) = NEW.reviewer_id
                  )
              )
       )
       AND NOT actor_has_review_scope(submission_row.organization_id,
           submission_row.responsible_department_id, submission_row.classification,
           submission_row.target_scope_type, submission_row.review_rule) THEN
        RAISE EXCEPTION 'Review decision lacks current reviewer authority' USING ERRCODE = '23514';
    END IF;
    SELECT count(*) INTO publication_count FROM published_version
     WHERE review_submission_id = NEW.review_submission_id;
    IF NEW.decision = 'APPROVED' THEN
        IF publication_count <> 0
           OR (submission_row.request_type = 'CONTENT' AND submission_row.publication_state <> 'PREPARING')
           OR (submission_row.request_type <> 'CONTENT' AND submission_row.publication_state <> 'NONE') THEN
            RAISE EXCEPTION 'Approval must enter PREPARING without activating a publication'
                USING ERRCODE = '23514';
        END IF;
    ELSIF publication_count <> 0 THEN
        RAISE EXCEPTION 'Rejected submission cannot be published' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM audit_event a WHERE a.review_decision_id = NEW.id
        AND a.event_type = 'KNOWLEDGE_REVIEW_DECIDED' AND a.outcome = 'SUCCESS') THEN
        RAISE EXCEPTION 'Review decision needs a separate audit record' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION arden.publication_change_target_state(p_submission_id uuid)
 RETURNS TABLE(target_is_current boolean, newer_version_preparing boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
    request review_submission%ROWTYPE;
BEGIN
    IF actor IS NULL THEN RETURN; END IF;
    SELECT s.* INTO request FROM review_submission s
     WHERE s.id = p_submission_id AND s.organization_id = org AND s.request_type <> 'CONTENT';
    IF NOT FOUND THEN RETURN; END IF;
    IF NOT (governance_is_org_admin(actor, org)
        -- 0043: the submitter may decide their own request as Root or as an IAM admin with Self-approval.
        OR (request.submitted_by_id = actor AND (iam_membership_has_permission(actor, org, 'ROOT')
            OR (org_admin_marker_held(actor, org) AND iam_membership_has_permission(actor, org, 'IAM_SELF_APPROVAL'))))
        OR actor_has_review_scope(request.organization_id, request.owner_department_id,
               request.classification, request.target_scope, request.review_rule)
        OR EXISTS (
            SELECT 1
              FROM company_document d
              LEFT JOIN published_version pv
                ON pv.id = request.target_published_version_id
               AND pv.document_id = d.id
             WHERE d.id = request.document_id
               AND COALESCE(pv.author_id, d.author_id) = actor
        )) THEN
        RETURN;
    END IF;
    RETURN QUERY SELECT
        EXISTS (SELECT 1 FROM current_publication cp WHERE cp.document_id = request.document_id
                  AND cp.organization_id = org AND cp.published_version_id = request.target_published_version_id),
        EXISTS (SELECT 1 FROM review_submission c WHERE c.document_id = request.document_id
                  AND c.status = 'APPROVED' AND c.publication_state = 'PREPARING');
END;
$function$;

-- 8. Align list_graph_monitor_documents onto current published_version.author_id, Flow 4 open statuses,
--    and Target-Readers-gated contributor Monitor access (ADR 0044 & 0045).
CREATE OR REPLACE FUNCTION arden.list_graph_monitor_documents(p_include_expired boolean)
 RETURNS TABLE(document_id uuid, published_version_id uuid, title text, management jsonb, owner_department_id uuid, owner_department_name text, author_display_name text, published_at timestamp with time zone, expiration_date text, readers_selection_id uuid, readers_mode text, readers_department_id uuid, readers_member_ids uuid[], knowledge_base_scope_type text, collection_id uuid, collection_name text, collection_allowed_types text[], is_author boolean, can_renew boolean, is_currently_readable boolean, open_target text, open_maintenance_case_count integer, is_unassigned_org_doc boolean, requires_audited_inspection boolean, actor_accountable boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    WITH base_context AS (
        SELECT NULLIF(current_setting('arden.organization_id', true), '')::uuid AS org_id,
               (now() AT TIME ZONE 'UTC')::date AS today
    ), actor_context AS (
        SELECT base.org_id,
               base.today,
               governance_actor_membership(base.org_id) AS actor_membership_id
          FROM base_context base
    ), context AS (
        SELECT actor.*,
               (
                   iam_membership_has_permission(actor.actor_membership_id, actor.org_id, 'ROOT')
                   OR governance_is_org_admin(actor.actor_membership_id, actor.org_id)
               ) AS is_admin
          FROM actor_context actor
    ), readable_ids AS MATERIALIZED (
        SELECT current_readable_document_ids() AS document_id
    ), actor_grants AS MATERIALIZED (
        SELECT g.scope,
               g.department_id,
               g.classifications,
               g.level,
               COALESCE(dep.status = 'ACTIVE', false) AS department_active
          FROM context ctx
          JOIN reviewer_grant g
            ON g.reviewer_id = ctx.actor_membership_id
           AND g.organization_id = ctx.org_id
          LEFT JOIN department dep
            ON dep.id = g.department_id
           AND dep.organization_id = g.organization_id
         WHERE ctx.actor_membership_id IS NOT NULL
           AND g.status = 'ACTIVE'
           AND g.valid_from <= now()
           AND (g.valid_until IS NULL OR g.valid_until > now())
    ), current_docs AS (
        SELECT cp.document_id AS document_id,
               pv.id AS published_version_id,
               pv.title,
               pv.metadata AS management,
               pv.classification,
               pv.owner_department_id AS owner_department_id,
               owner_department.name AS owner_department_name,
               pv.published_at,
               kb.scope AS knowledge_base_scope_type,
               publication_expiration_date(pv.id, pv.metadata) AS expiration_on,
               COALESCE(cp.reader_policy_id, pv.reader_policy_id) AS readers_selection_id,
               rs.mode AS readers_mode,
               rs.department_id AS readers_department_id,
               version_rs.mode AS review_reader_mode,
               ARRAY(
                   SELECT sr.membership_id
                     FROM policy_reader sr
                    WHERE sr.reader_policy_id = COALESCE(cp.reader_policy_id, pv.reader_policy_id)
                    ORDER BY sr.position
               ) AS readers_member_ids,
               cp.target_scope AS target_scope_type,
               COALESCE(pv.author_id, d.author_id) AS author_membership_id,
               kc.id AS collection_id,
               kc.name AS collection_name,
               kc.allowed_types AS collection_allowed_types
          FROM context ctx
          JOIN current_publication cp
            ON cp.organization_id = ctx.org_id
          JOIN company_document d
            ON d.id = cp.document_id
           AND d.organization_id = cp.organization_id
           AND d.status = 'ACTIVE'
          JOIN published_version pv
            ON pv.id = cp.published_version_id
           AND pv.document_id = cp.document_id
          JOIN knowledge_base kb
            ON kb.id = pv.knowledge_base_id
           AND kb.organization_id = cp.organization_id
          LEFT JOIN department owner_department
            ON owner_department.id = pv.owner_department_id
           AND owner_department.organization_id = cp.organization_id
          LEFT JOIN reader_policy rs
            ON rs.id = COALESCE(cp.reader_policy_id, pv.reader_policy_id)
          LEFT JOIN reader_policy version_rs
            ON version_rs.id = pv.reader_policy_id
          LEFT JOIN handbook_placement kcp
            ON kcp.document_id = cp.document_id
           AND kcp.organization_id = cp.organization_id
          LEFT JOIN handbook kc
            ON kc.id = kcp.handbook_id
           AND kc.organization_id = cp.organization_id
           AND kc.status = 'ACTIVE'
         WHERE ctx.actor_membership_id IS NOT NULL
           AND cp.valid_from <= now()
           AND (cp.valid_until IS NULL OR cp.valid_until > now())
           AND pv.published_at <= now()
    ), scoped AS (
        SELECT c.*,
               ctx.today,
               ctx.is_admin,
               (c.author_membership_id = ctx.actor_membership_id) AS is_author,
               (c.document_id IN (SELECT document_id FROM readable_ids)) AS is_currently_readable,
               (
                   NOT (c.expiration_on IS NOT NULL AND c.expiration_on < ctx.today)
                   AND c.document_id IN (SELECT document_id FROM readable_ids)
                   AND EXISTS (
                       SELECT 1 FROM published_version pv_c
                        WHERE pv_c.document_id = c.document_id
                          AND pv_c.author_id = ctx.actor_membership_id
                   )
               ) AS is_contributor,
               (EXISTS (
                   SELECT 1
                     FROM actor_grants ag
                    WHERE c.classification = ANY(ag.classifications)
                      AND (c.classification <> 'RESTRICTED' OR ag.level IN ('SPECIALIST', 'SENIOR'))
                      AND CASE WHEN COALESCE(c.review_reader_mode,
                              CASE c.target_scope_type WHEN 'DEPARTMENT' THEN 'DEPARTMENT' ELSE 'ORGANIZATION' END
                          ) = 'ORGANIZATION'
                          THEN ag.scope = 'ORGANIZATION'
                          ELSE ag.scope = 'DEPARTMENT'
                               AND ag.department_id = c.owner_department_id
                               AND ag.department_active
                      END
               ) AND c.author_membership_id IS DISTINCT FROM ctx.actor_membership_id) AS is_disjoint_reviewer,
               (c.expiration_on IS NOT NULL AND c.expiration_on < ctx.today) AS is_expired,
               COALESCE(c.readers_mode,
                   CASE c.target_scope_type WHEN 'ORGANIZATION' THEN 'ORGANIZATION' ELSE 'DEPARTMENT' END
               ) AS governance_reader_mode
          FROM current_docs c
          CROSS JOIN context ctx
    ), visible AS (
        SELECT s.*
          FROM scoped s
         WHERE (s.is_currently_readable OR s.is_author OR s.is_disjoint_reviewer OR s.is_admin)
           AND (p_include_expired IS TRUE OR NOT s.is_expired)
    ), routed AS (
        SELECT v.*,
               (v.is_author OR v.is_disjoint_reviewer OR v.is_admin OR v.is_contributor) AS actor_accountable,
               CASE
                   WHEN v.is_currently_readable AND NOT v.is_expired THEN 'READER'
                   WHEN v.is_author THEN 'MY_CONTRIBUTIONS'
                   WHEN v.is_disjoint_reviewer THEN 'RESPONSIBLE_VIEW'
                   WHEN v.is_admin THEN 'ADMIN_INSPECTION'
                   ELSE 'READER'
               END AS open_target
          FROM visible v
    ), renewal_pending AS (
        SELECT s.document_id AS document_id
          FROM review_submission s
          JOIN context ctx ON ctx.org_id = s.organization_id
         WHERE s.request_type = 'RENEWAL'
           AND s.status = 'PENDING_REVIEW'
         GROUP BY s.document_id
    ), open_case_counts AS (
        SELECT mc.document_id,
               mc.published_version_id,
               count(*)::integer AS open_count
          FROM maintenance_case mc
          JOIN context ctx ON ctx.org_id = mc.organization_id
         WHERE mc.reporter_status IN ('Submitted', 'In Progress')
           AND EXISTS (
               SELECT 1
                 FROM visible v
                WHERE v.is_admin OR v.is_disjoint_reviewer
           )
         GROUP BY mc.document_id, mc.published_version_id
    ), visible_ids AS (
        SELECT array_agg(r.published_version_id) AS ids
          FROM routed r
    ), author_chunks AS (
        SELECT ids[starts.start_index:starts.start_index + 999] AS chunk
          FROM visible_ids
          CROSS JOIN LATERAL generate_series(1, COALESCE(cardinality(ids), 0), 1000) AS starts(start_index)
    ), author_names AS (
        SELECT names.published_version_id,
               names.author_name
          FROM author_chunks chunks
          CROSS JOIN LATERAL list_publication_author_names(chunks.chunk) AS names
    )
    SELECT r.document_id,
           r.published_version_id,
           r.title,
           r.management,
           r.owner_department_id,
           COALESCE(r.owner_department_name, 'Unknown department') AS owner_department_name,
           an.author_name AS author_display_name,
           r.published_at,
           to_char(r.expiration_on, 'YYYY-MM-DD') AS expiration_date,
           r.readers_selection_id,
           r.readers_mode,
           r.readers_department_id,
           CASE WHEN r.is_currently_readable THEN r.readers_member_ids ELSE ARRAY[]::uuid[] END AS readers_member_ids,
           r.knowledge_base_scope_type,
           r.collection_id,
           r.collection_name,
           r.collection_allowed_types,
           r.is_author,
           (
               r.expiration_on IS NOT NULL
               AND rp.document_id IS NULL
               AND (
                   r.is_author
                   OR NOT renewal_member_active(r.author_membership_id)
                   OR r.expiration_on <= r.today + 7
               )
               AND (
                   r.is_author
                   OR r.is_admin
                   OR EXISTS (
                       SELECT 1
                         FROM actor_grants ag
                        WHERE (r.governance_reader_mode = 'ORGANIZATION' AND ag.scope = 'ORGANIZATION')
                           OR (r.governance_reader_mode <> 'ORGANIZATION'
                               AND ag.scope = 'DEPARTMENT'
                               AND ag.department_id = r.owner_department_id)
                   )
               )
           ) AS can_renew,
           r.is_currently_readable,
           r.open_target,
           CASE
               WHEN r.is_admin OR r.is_disjoint_reviewer THEN COALESCE(occ.open_count, 0)
               ELSE NULL
           END AS open_maintenance_case_count,
           (
               COALESCE(r.readers_mode,
                   CASE WHEN r.knowledge_base_scope_type = 'ORGANIZATION' THEN 'ORGANIZATION' ELSE 'DEPARTMENT' END
               ) = 'ORGANIZATION'
               AND r.collection_id IS NULL
           ) AS is_unassigned_org_doc,
           (r.open_target = 'ADMIN_INSPECTION') AS requires_audited_inspection,
           r.actor_accountable
      FROM routed r
      LEFT JOIN renewal_pending rp ON rp.document_id = r.document_id
      LEFT JOIN open_case_counts occ
        ON occ.document_id = r.document_id
       AND occ.published_version_id = r.published_version_id
      LEFT JOIN author_names an ON an.published_version_id = r.published_version_id
     ORDER BY r.published_at DESC, r.document_id ASC;
$function$;

-- 9. Discard-as-reset for unfinished update drafts on published documents (ADR 0044 Decision #4).
-- Preserves 0093 (no DELETE/decrement on working_version) and 0101 (no ARCHIVED on published docs).
CREATE OR REPLACE FUNCTION arden.discard_update_draft(
    p_document_id uuid,
    p_expected_version integer,
    p_request_id text
)
 RETURNS TABLE(outcome text, current_version integer, replaced_file_uri text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    doc company_document%ROWTYPE;
    cur_pub current_publication%ROWTYPE;
    cur_ver published_version%ROWTYPE;
    cur_sub review_submission%ROWTYPE;
    cur_wv working_version%ROWTYPE;
    pub_wv_size bigint;
    is_root boolean := false;
    is_governance_admin boolean := false;
    can_maintain boolean := false;
    lock_abandoned boolean := false;
    next_version integer;
    replaced_uri text := NULL;
    is_open_working boolean := false;
BEGIN
    IF actor IS NULL OR p_document_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::integer, NULL::text;
        RETURN;
    END IF;

    SELECT * INTO doc
      FROM company_document
     WHERE id = p_document_id AND organization_id = org AND status = 'ACTIVE'
     FOR UPDATE;
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::integer, NULL::text;
        RETURN;
    END IF;

    SELECT * INTO cur_pub
      FROM current_publication
     WHERE document_id = doc.id AND organization_id = org;
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'NOT_PUBLISHED'::text, doc.current_version_no, NULL::text;
        RETURN;
    END IF;

    SELECT * INTO cur_ver
      FROM published_version
     WHERE id = cur_pub.published_version_id AND document_id = doc.id;
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'NOT_PUBLISHED'::text, doc.current_version_no, NULL::text;
        RETURN;
    END IF;

    is_root := iam_membership_has_permission(actor, org, 'ROOT');
    is_governance_admin := governance_is_org_admin(actor, org);
    can_maintain := actor_can_maintain_published_document(doc.id)
        OR (
            -- Keep discard available to the current eligible editor who owns the lock even after expiry
            -- (while keeping save and submit disabled after expiry).
            doc.active_editor_id = actor
            AND doc.owner_department_id IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM department dep
                 WHERE dep.id = doc.owner_department_id
                   AND dep.organization_id = org
                   AND dep.status = 'ACTIVE'
            )
            AND EXISTS (
                SELECT 1 FROM department_membership dm
                 WHERE dm.membership_id = actor
                   AND dm.department_id = doc.owner_department_id
                   AND dm.status = 'ACTIVE'
            )
            AND (
                actor_in_reader_selection(COALESCE(cur_pub.reader_policy_id, cur_ver.reader_policy_id))
                OR (
                    doc.author_id = actor
                    AND COALESCE(cur_ver.author_id, doc.author_id) = actor
                )
            )
        );

    IF NOT (is_root OR is_governance_admin OR can_maintain) THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::integer, NULL::text;
        RETURN;
    END IF;

    IF NOT (is_root OR is_governance_admin) THEN
        IF doc.active_editor_id IS NOT NULL AND doc.active_editor_id <> actor THEN
            lock_abandoned := (
                doc.active_editor_updated_at <= now() - interval '24 hours'
                OR NOT renewal_member_active(doc.active_editor_id)
                OR (
                    NOT iam_membership_has_permission(doc.active_editor_id, org, 'ROOT')
                    AND NOT EXISTS (
                        SELECT 1 FROM department_membership dm
                         WHERE dm.membership_id = doc.active_editor_id
                           AND dm.department_id = doc.owner_department_id
                           AND dm.status = 'ACTIVE'
                    )
                )
            );
            IF NOT lock_abandoned THEN
                RETURN QUERY SELECT 'LOCKED'::text, doc.current_version_no, NULL::text;
                RETURN;
            END IF;
        END IF;
    END IF;

    IF doc.current_version_no <> p_expected_version THEN
        RETURN QUERY SELECT 'CONFLICT'::text, doc.current_version_no, NULL::text;
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1 FROM review_submission s
         WHERE s.document_id = doc.id
           AND (s.status = 'PENDING_REVIEW' OR (s.status = 'APPROVED' AND s.publication_state = 'PREPARING'))
    ) THEN
        RETURN QUERY SELECT 'PENDING_REVIEW'::text, doc.current_version_no, NULL::text;
        RETURN;
    END IF;

    SELECT * INTO cur_sub FROM review_submission WHERE id = cur_ver.review_submission_id;
    SELECT wv.size_bytes INTO pub_wv_size FROM working_version wv WHERE wv.id = cur_sub.working_version_id;
    SELECT * INTO cur_wv
      FROM working_version
     WHERE document_id = doc.id AND version_no = doc.current_version_no;

    next_version := doc.current_version_no + 1;

    UPDATE company_document
       SET title = cur_ver.title,
           classification = cur_ver.classification,
           metadata = cur_ver.metadata,
           reader_policy_id = COALESCE(cur_pub.reader_policy_id, cur_ver.reader_policy_id),
           target_scope = cur_pub.target_scope,
           active_editor_id = NULL,
           active_editor_updated_at = NULL,
           updated_at = now()
     WHERE id = doc.id;

    is_open_working := cur_wv.id IS NOT NULL
        AND cur_wv.sealed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM review_submission s WHERE s.working_version_id = cur_wv.id);

    IF is_open_working THEN
        UPDATE working_version
           SET version_no = next_version,
               file_uri = cur_ver.file_uri,
               mime_type = cur_sub.mime_type,
               content_hash = cur_ver.content_hash,
               size_bytes = pub_wv_size
         WHERE id = cur_wv.id;

        UPDATE company_document
           SET current_version_no = next_version,
               updated_at = now()
         WHERE id = doc.id;

        IF cur_wv.file_uri IS DISTINCT FROM cur_ver.file_uri
           AND NOT EXISTS (
               SELECT 1 FROM working_version WHERE file_uri = cur_wv.file_uri
               UNION ALL
               SELECT 1 FROM review_submission WHERE file_uri = cur_wv.file_uri
               UNION ALL
               SELECT 1 FROM published_version WHERE file_uri = cur_wv.file_uri
           ) THEN
            replaced_uri := cur_wv.file_uri;
        END IF;
    ELSE
        INSERT INTO working_version (document_id, version_no, file_uri, mime_type, content_hash, size_bytes)
        VALUES (doc.id, next_version, cur_ver.file_uri, cur_sub.mime_type, cur_ver.content_hash, pub_wv_size);
    END IF;

    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (
        org,
        actor,
        'SHARED_DRAFT_UPDATE_DISCARDED',
        'SUCCESS',
        jsonb_build_object(
            'draftId', doc.id,
            'previousVersion', doc.current_version_no,
            'version', next_version,
            'releasedEditorId', doc.active_editor_id,
            'discardedByGovernance', (is_governance_admin AND NOT is_root AND doc.active_editor_id IS DISTINCT FROM actor),
            'requestId', COALESCE(p_request_id, '')
        )
    );

    RETURN QUERY SELECT 'DISCARDED'::text, next_version, replaced_uri;
END;
$function$;
REVOKE ALL ON FUNCTION arden.discard_update_draft(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.discard_update_draft(uuid, integer, text) TO arden_runtime;

-- 10. Explicit audited Owner Department transfer for published documents (ADR 0044 Decision #3).
CREATE OR REPLACE FUNCTION arden.transfer_document_owner_department(
    p_document_id uuid,
    p_target_department_id uuid,
    p_reason text,
    p_request_id text
)
 RETURNS TABLE(outcome text, previous_department_id uuid, target_department_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    clean_reason text := btrim(COALESCE(p_reason, ''));
    doc company_document%ROWTYPE;
    current_pv_id uuid;
BEGIN
    IF actor IS NULL
       OR NOT (
           iam_membership_has_permission(actor, org, 'ROOT')
           OR governance_is_org_admin(actor, org)
       ) THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid, NULL::uuid;
        RETURN;
    END IF;

    IF p_document_id IS NULL OR p_target_department_id IS NULL THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid, NULL::uuid;
        RETURN;
    END IF;

    IF char_length(clean_reason) NOT BETWEEN 1 AND 1000 THEN
        RETURN QUERY SELECT 'INVALID_REASON'::text, NULL::uuid, NULL::uuid;
        RETURN;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM department dep
         WHERE dep.id = p_target_department_id
           AND dep.organization_id = org
           AND dep.status = 'ACTIVE'
    ) THEN
        RETURN QUERY SELECT 'INVALID_DEPARTMENT'::text, NULL::uuid, NULL::uuid;
        RETURN;
    END IF;

    SELECT * INTO doc
      FROM company_document
     WHERE id = p_document_id AND organization_id = org AND status = 'ACTIVE'
     FOR UPDATE;
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid, NULL::uuid;
        RETURN;
    END IF;

    SELECT cp.published_version_id INTO current_pv_id
      FROM current_publication cp
     WHERE cp.document_id = doc.id AND cp.organization_id = org;
    IF current_pv_id IS NULL THEN
        RETURN QUERY SELECT 'NOT_PUBLISHED'::text, doc.owner_department_id, p_target_department_id;
        RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM review_submission s WHERE s.document_id = doc.id AND s.status = 'PENDING_REVIEW') THEN
        RETURN QUERY SELECT 'PENDING_REVIEW'::text, doc.owner_department_id, p_target_department_id;
        RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM review_submission s WHERE s.document_id = doc.id
                AND s.status = 'APPROVED' AND s.publication_state = 'PREPARING') THEN
        RETURN QUERY SELECT 'PREPARING'::text, doc.owner_department_id, p_target_department_id;
        RETURN;
    END IF;

    IF doc.owner_department_id = p_target_department_id THEN
        RETURN QUERY SELECT 'UNCHANGED'::text, doc.owner_department_id, p_target_department_id;
        RETURN;
    END IF;

    UPDATE company_document
       SET owner_department_id = p_target_department_id,
           updated_at = now()
     WHERE id = doc.id;

    PERFORM set_config('arden.transfer_owner_department_active', 'on', true);
    UPDATE published_version
       SET owner_department_id = p_target_department_id
     WHERE id = current_pv_id;
    PERFORM set_config('arden.transfer_owner_department_active', '', true);

    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (
        org,
        actor,
        'DOCUMENT_OWNER_DEPARTMENT_TRANSFERRED',
        'SUCCESS',
        jsonb_build_object(
            'documentId', doc.id,
            'publishedVersionId', current_pv_id,
            'previousDepartmentId', doc.owner_department_id,
            'targetDepartmentId', p_target_department_id,
            'reason', clean_reason,
            'requestId', COALESCE(p_request_id, '')
        )
    );

    RETURN QUERY SELECT 'TRANSFERRED'::text, doc.owner_department_id, p_target_department_id;
END;
$function$;
REVOKE ALL ON FUNCTION arden.transfer_document_owner_department(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.transfer_document_owner_department(uuid, uuid, text, text) TO arden_runtime;

-- 11. Authorized READER_CHANGE / WITHDRAWAL submission creator (ADR 0044 Decision #5).
-- Safely reads the frozen published submission across FORCE RLS for eligible contributors,
-- IAM_DOCUMENT_GOVERNANCE, and Root, and routes to the current Owner Department after transfers.
CREATE OR REPLACE FUNCTION arden.create_publication_change_request(
    p_document_id uuid,
    p_request_type text,
    p_reason text,
    p_proposed_reader_policy_id uuid,
    p_idempotency_key uuid,
    p_request_id text
)
 RETURNS TABLE(outcome text, submission_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    replay review_submission%ROWTYPE;
    doc company_document%ROWTYPE;
    cur_pub current_publication%ROWTYPE;
    cur_ver published_version%ROWTYPE;
    base_sub review_submission%ROWTYPE;
    is_root boolean := false;
    is_governance_admin boolean := false;
    is_expired boolean := false;
    can_request boolean := false;
    effective_owner_dept uuid;
    created_id uuid;
BEGIN
    IF actor IS NULL OR p_document_id IS NULL OR p_idempotency_key IS NULL
       OR p_request_type NOT IN ('READER_CHANGE', 'WITHDRAWAL') THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid;
        RETURN;
    END IF;

    SELECT * INTO replay
      FROM review_submission s
     WHERE s.organization_id = org
       AND s.submitted_by_id = actor
       AND s.submit_request_id = p_idempotency_key;
    IF FOUND THEN
        IF replay.document_id = p_document_id AND replay.request_type = p_request_type THEN
            RETURN QUERY SELECT 'REPLAYED'::text, replay.id;
        ELSE
            RETURN QUERY SELECT 'CONFLICT'::text, NULL::uuid;
        END IF;
        RETURN;
    END IF;

    SELECT * INTO doc
      FROM company_document
     WHERE id = p_document_id AND organization_id = org AND status = 'ACTIVE'
     FOR UPDATE;
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid;
        RETURN;
    END IF;

    SELECT * INTO cur_pub
      FROM current_publication
     WHERE document_id = doc.id AND organization_id = org;
    IF NOT FOUND THEN
        IF doc.author_id = actor
           OR iam_membership_has_permission(actor, org, 'ROOT')
           OR governance_is_org_admin(actor, org) THEN
            RETURN QUERY SELECT 'NOT_PUBLISHED'::text, NULL::uuid;
        ELSE
            RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid;
        END IF;
        RETURN;
    END IF;

    SELECT * INTO cur_ver
      FROM published_version
     WHERE id = cur_pub.published_version_id AND document_id = doc.id;
    SELECT * INTO base_sub
      FROM review_submission
     WHERE id = cur_ver.review_submission_id;

    is_root := iam_membership_has_permission(actor, org, 'ROOT');
    is_governance_admin := governance_is_org_admin(actor, org);
    is_expired := COALESCE(
        publication_expiration_date(cur_ver.id, cur_ver.metadata) < (now() AT TIME ZONE 'UTC')::date,
        false
    );

    IF p_request_type = 'READER_CHANGE' THEN
        can_request := is_root
            OR is_governance_admin
            OR actor_can_maintain_published_document(doc.id)
            OR (
                doc.author_id = actor
                AND NOT is_expired
                AND (
                    COALESCE(cur_pub.reader_policy_id, cur_ver.reader_policy_id) IS NULL
                    OR actor_in_reader_selection(COALESCE(cur_pub.reader_policy_id, cur_ver.reader_policy_id))
                )
            );
    ELSE
        can_request := is_root OR is_governance_admin OR doc.author_id = actor;
    END IF;

    IF NOT can_request THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid;
        RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM review_submission s WHERE s.document_id = doc.id AND s.status = 'PENDING_REVIEW') THEN
        RETURN QUERY SELECT 'CONFLICT'::text, NULL::uuid;
        RETURN;
    END IF;

    effective_owner_dept := COALESCE(cur_ver.owner_department_id, doc.owner_department_id, base_sub.owner_department_id);

    INSERT INTO review_submission (
        organization_id, document_id, working_version_id, snapshot_version_no,
        submitted_by_id, target_scope, target_department_id, owner_department_id,
        title, classification, policy_version, review_rule, file_uri, mime_type,
        content_hash, submit_request_id, proposed_reader_policy_id, request_type,
        request_reason, target_published_version_id
    )
    VALUES (
        base_sub.organization_id, base_sub.document_id, base_sub.working_version_id, base_sub.snapshot_version_no,
        actor, base_sub.target_scope,
        CASE WHEN base_sub.target_scope = 'DEPARTMENT' THEN effective_owner_dept ELSE NULL END,
        effective_owner_dept,
        base_sub.title, base_sub.classification, base_sub.policy_version, base_sub.review_rule,
        base_sub.file_uri, base_sub.mime_type, base_sub.content_hash, p_idempotency_key,
        p_proposed_reader_policy_id, p_request_type, p_reason, cur_ver.id
    )
    RETURNING id INTO created_id;

    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (
        org,
        actor,
        'KNOWLEDGE_CHANGE_REQUESTED',
        'SUCCESS',
        jsonb_build_object(
            'submissionId', created_id,
            'draftId', doc.id,
            'requestType', p_request_type,
            'publishedVersionId', cur_ver.id,
            'requestId', COALESCE(p_request_id, '')
        )
    );

    RETURN QUERY SELECT 'REQUESTED'::text, created_id;
END;
$function$;
REVOKE ALL ON FUNCTION arden.create_publication_change_request(uuid, text, text, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.create_publication_change_request(uuid, text, text, uuid, uuid, text) TO arden_runtime;

-- 12. Batched multi-contributor provenance & active-editor lookup (ADR 0044 Decision #6).
-- Never returns departed/inactive member UUIDs (memberId is strictly NULL when displayName is NULL).
-- Never returns reviewer/approver identities (published_by_id is never read).
CREATE OR REPLACE FUNCTION arden.list_document_provenance(p_document_ids uuid[])
 RETURNS TABLE(
     document_id uuid,
     original_author_id uuid,
     original_author_display_name text,
     contributors jsonb,
     version_authors jsonb,
     can_update boolean,
     active_editor_is_self boolean,
     active_editor_display_name text,
     active_editor_updated_at timestamptz,
     active_editor_stale boolean,
     has_pending_submission boolean
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    WITH ctx AS (
        SELECT NULLIF(current_setting('arden.organization_id', true), '')::uuid AS org_id,
               governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid) AS actor_id
    ), actor_flags AS (
        SELECT ctx.org_id,
               ctx.actor_id,
               (
                   ctx.actor_id IS NOT NULL
                   AND (
                       iam_membership_has_permission(ctx.actor_id, ctx.org_id, 'ROOT')
                       OR governance_is_org_admin(ctx.actor_id, ctx.org_id)
                   )
               ) AS is_admin
          FROM ctx
    ), readable_docs AS MATERIALIZED (
        SELECT current_readable_document_ids() AS id
    ), requested AS (
        SELECT DISTINCT unnest(p_document_ids) AS id
          FROM actor_flags af
         WHERE af.actor_id IS NOT NULL
           AND p_document_ids IS NOT NULL
           AND cardinality(p_document_ids) <= 1000
    ), authorized_docs AS (
        SELECT d.id,
               d.organization_id,
               d.author_id,
               d.owner_department_id,
               d.active_editor_id,
               d.active_editor_updated_at,
               af.actor_id,
               af.is_admin,
               actor_can_maintain_published_document(d.id) AS can_maintain,
               actor_can_access_unpublished_draft(d.id, d.author_id, d.owner_department_id, d.active_editor_id) AS can_access_draft,
               (
                   d.id IN (SELECT id FROM readable_docs)
                   OR actor_can_maintain_published_document(d.id)
                   OR actor_can_access_unpublished_draft(d.id, d.author_id, d.owner_department_id, d.active_editor_id)
               ) AS can_read_identities
          FROM requested req
          JOIN actor_flags af ON true
          JOIN company_document d
            ON d.id = req.id
           AND d.organization_id = af.org_id
           AND d.status = 'ACTIVE'
         WHERE d.id IN (SELECT id FROM readable_docs)
            OR actor_can_maintain_published_document(d.id)
            OR actor_can_access_unpublished_draft(d.id, d.author_id, d.owner_department_id, d.active_editor_id)
            OR af.is_admin
            OR EXISTS (
                SELECT 1
                  FROM current_publication cp
                  JOIN published_version cpv ON cpv.id = cp.published_version_id
                 WHERE cp.document_id = d.id
                   AND cp.organization_id = af.org_id
                   AND maintenance_reviewer_eligible(af.actor_id, cpv.id)
            )
    ), doc_versions AS (
        SELECT ad.id AS document_id,
               ad.organization_id,
               ad.author_id AS original_author_id,
               pv.id AS published_version_id,
               COALESCE(pv.author_id, ad.author_id) AS version_author_id,
               pv.published_at,
               row_number() OVER (PARTITION BY pv.document_id ORDER BY pv.version_no ASC, pv.published_at ASC, pv.id ASC) AS seq_no
          FROM authorized_docs ad
          JOIN published_version pv ON pv.document_id = ad.id
         WHERE ad.can_read_identities
           AND pv.published_at <= now()
    ), resolved_versions AS (
        SELECT dv.document_id,
               dv.published_version_id,
               dv.version_author_id,
               dv.original_author_id,
               dv.published_at,
               dv.seq_no,
               CASE
                   WHEN m.id IS NULL OR a.id IS NULL THEN NULL
                   WHEN iam_membership_has_permission(m.id, dv.organization_id, 'ROOT') THEN 'Root'
                   ELSE NULLIF(btrim(a.full_name), '')
               END AS display_name,
               m.id AS active_member_id
          FROM doc_versions dv
          LEFT JOIN membership m
            ON m.id = dv.version_author_id
           AND m.organization_id = dv.organization_id
           AND m.status = 'ACTIVE'
          LEFT JOIN account a
            ON a.id = m.account_id
           AND a.status = 'ACTIVE'
    ), contributor_rows AS (
        SELECT rv.document_id,
               rv.version_author_id,
               CASE WHEN max(rv.display_name) IS NOT NULL THEN max(rv.active_member_id::text)::uuid ELSE NULL END AS member_id,
               max(rv.display_name) AS display_name,
               max(rv.published_at) AS latest_published_at
          FROM resolved_versions rv
         WHERE rv.version_author_id IS DISTINCT FROM rv.original_author_id
         GROUP BY rv.document_id, rv.version_author_id
    ), contributors_json AS (
        SELECT cr.document_id,
               jsonb_agg(
                   jsonb_build_object(
                       'memberId', CASE WHEN cr.display_name IS NOT NULL THEN cr.member_id ELSE NULL END,
                       'displayName', cr.display_name,
                       'latestPublishedAt', to_char(cr.latest_published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                   )
                   ORDER BY cr.latest_published_at DESC, cr.version_author_id ASC
               ) AS items
          FROM contributor_rows cr
         GROUP BY cr.document_id
    ), version_authors_json AS (
        SELECT rv.document_id,
               jsonb_object_agg(
                   rv.published_version_id::text,
                   jsonb_build_object(
                       'memberId', CASE WHEN rv.display_name IS NOT NULL THEN rv.active_member_id ELSE NULL END,
                       'displayName', rv.display_name
                   )
               ) AS items
          FROM resolved_versions rv
         GROUP BY rv.document_id
    )
    SELECT ad.id AS document_id,
           CASE
               WHEN ad.can_read_identities AND orig_name.val IS NOT NULL THEN orig_m.id
               ELSE NULL
           END AS original_author_id,
           CASE
               WHEN ad.can_read_identities THEN orig_name.val
               ELSE NULL
           END AS original_author_display_name,
           CASE
               WHEN ad.can_read_identities THEN COALESCE(cj.items, '[]'::jsonb)
               ELSE '[]'::jsonb
           END AS contributors,
           CASE
               WHEN ad.can_read_identities THEN COALESCE(vaj.items, '{}'::jsonb)
               ELSE '{}'::jsonb
           END AS version_authors,
           ad.can_maintain AS can_update,
           CASE
               WHEN (ad.can_maintain OR ad.can_access_draft OR ad.is_admin)
                    AND ad.active_editor_id IS NOT NULL
               THEN (ad.active_editor_id = ad.actor_id)
               ELSE false
           END AS active_editor_is_self,
           CASE
               WHEN (ad.can_maintain OR ad.can_access_draft OR ad.is_admin)
                    AND ad.active_editor_id IS NOT NULL
               THEN ed_name.val
               ELSE NULL
           END AS active_editor_display_name,
           CASE
               WHEN (ad.can_maintain OR ad.can_access_draft OR ad.is_admin)
               THEN ad.active_editor_updated_at
               ELSE NULL
           END AS active_editor_updated_at,
           CASE
               WHEN (ad.can_maintain OR ad.can_access_draft OR ad.is_admin)
                    AND ad.active_editor_id IS NOT NULL
               THEN (
                   ad.active_editor_updated_at <= now() - interval '24 hours'
                   OR ed_m.id IS NULL
                   OR ed_a.id IS NULL
                   OR (
                       NOT iam_membership_has_permission(ed_m.id, ad.organization_id, 'ROOT')
                       AND NOT EXISTS (
                           SELECT 1 FROM department_membership dm
                            WHERE dm.membership_id = ed_m.id
                              AND dm.department_id = ad.owner_department_id
                              AND dm.status = 'ACTIVE'
                       )
                   )
               )
               ELSE false
           END AS active_editor_stale,
           CASE
               WHEN (ad.can_maintain OR ad.can_access_draft OR ad.is_admin)
               THEN EXISTS (
                   SELECT 1 FROM review_submission s
                    WHERE s.document_id = ad.id AND s.status = 'PENDING_REVIEW'
               )
               ELSE false
           END AS has_pending_submission
      FROM authorized_docs ad
      LEFT JOIN membership orig_m
        ON orig_m.id = ad.author_id
       AND orig_m.organization_id = ad.organization_id
       AND orig_m.status = 'ACTIVE'
      LEFT JOIN account orig_a
        ON orig_a.id = orig_m.account_id
       AND orig_a.status = 'ACTIVE'
      CROSS JOIN LATERAL (
          SELECT CASE
              WHEN orig_m.id IS NULL OR orig_a.id IS NULL THEN NULL
              WHEN iam_membership_has_permission(orig_m.id, ad.organization_id, 'ROOT') THEN 'Root'
              ELSE NULLIF(btrim(orig_a.full_name), '')
          END AS val
      ) orig_name
      LEFT JOIN membership ed_m
        ON ed_m.id = ad.active_editor_id
       AND ed_m.organization_id = ad.organization_id
       AND ed_m.status = 'ACTIVE'
      LEFT JOIN account ed_a
        ON ed_a.id = ed_m.account_id
       AND ed_a.status = 'ACTIVE'
      CROSS JOIN LATERAL (
          SELECT CASE
              WHEN ed_m.id IS NULL OR ed_a.id IS NULL THEN NULL
              WHEN iam_membership_has_permission(ed_m.id, ad.organization_id, 'ROOT') THEN 'Root'
              ELSE NULLIF(btrim(ed_a.full_name), '')
          END AS val
      ) ed_name
      LEFT JOIN contributors_json cj ON cj.document_id = ad.id
      LEFT JOIN version_authors_json vaj ON vaj.document_id = ad.id;
$function$;
REVOKE ALL ON FUNCTION arden.list_document_provenance(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.list_document_provenance(uuid[]) TO arden_runtime;

-- 13. Allow MAINTENANCE_CASE_UPDATED notifications to point to DOCUMENT for F4-05b Owner Department handoff
-- (keeps internal case IDs and reviewer rationale private from non-reviewer department maintainers).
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
    OR (event_type = 'MAINTENANCE_CASE_UPDATED'
        AND resource_type IN ('MAINTENANCE_CASE', 'DOCUMENT')
        AND resource_id IS NOT NULL)
    OR (event_type IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
        AND resource_type = 'ORGANIZATION_DELETION' AND resource_id IS NOT NULL));

-- 14. Searchable Flow 4 publication-request picker & F4-05b Owner Department handoff notifications.
CREATE OR REPLACE FUNCTION arden.list_maintenance_publication_requests(p_case_id uuid)
 RETURNS TABLE(
     submission_id uuid,
     request_type text,
     status text,
     publication_state text,
     version_label text,
     title text,
     submitted_at timestamptz
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    row_case maintenance_case%ROWTYPE;
BEGIN
    IF actor IS NULL OR p_case_id IS NULL THEN RETURN; END IF;
    SELECT * INTO row_case FROM maintenance_case
     WHERE id = p_case_id AND organization_id = org;
    IF NOT FOUND THEN RETURN; END IF;
    IF NOT (
        iam_membership_has_permission(actor, org, 'ROOT')
        OR governance_is_org_admin(actor, org)
        OR maintenance_reviewer_eligible(actor, row_case.published_version_id)
    ) THEN
        RETURN;
    END IF;
    RETURN QUERY
    SELECT s.id AS submission_id,
           s.request_type,
           s.status,
           s.publication_state,
           NULLIF(btrim(s.metadata ->> 'version'), '') AS version_label,
           s.title,
           s.submitted_at
      FROM review_submission s
     WHERE s.organization_id = org
       AND s.document_id = row_case.document_id
       AND s.request_type IN ('CONTENT', 'WITHDRAWAL')
       AND s.status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')
     ORDER BY s.submitted_at DESC, s.id DESC
     LIMIT 50;
END;
$function$;
REVOKE ALL ON FUNCTION arden.list_maintenance_publication_requests(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.list_maintenance_publication_requests(uuid) TO arden_runtime;

CREATE OR REPLACE FUNCTION arden.notify_owner_department_handoff(
    p_case_id uuid,
    p_key text,
    p_message text
)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(org);
    row_case maintenance_case%ROWTYPE;
    doc company_document%ROWTYPE;
    cur_pub current_publication%ROWTYPE;
    cur_ver published_version%ROWTYPE;
    effective_policy_id uuid;
    written integer := 0;
BEGIN
    IF actor IS NULL OR p_case_id IS NULL
       OR p_key IS NULL OR char_length(btrim(p_key)) NOT BETWEEN 1 AND 160
       OR p_message IS NULL OR char_length(btrim(p_message)) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'Invalid Owner Department handoff notice' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO row_case FROM maintenance_case
     WHERE id = p_case_id AND organization_id = org;
    IF NOT FOUND
       OR row_case.reporter_status NOT IN ('Submitted', 'In Progress')
       OR row_case.assignee_id IS DISTINCT FROM actor
       OR NOT maintenance_reviewer_eligible(actor, row_case.published_version_id) THEN
        RAISE EXCEPTION 'Maintenance handoff is unavailable' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO doc FROM company_document
     WHERE id = row_case.document_id AND organization_id = org AND status = 'ACTIVE';
    IF NOT FOUND THEN RETURN 0; END IF;

    SELECT * INTO cur_pub FROM current_publication
     WHERE document_id = doc.id AND organization_id = org;
    IF NOT FOUND THEN RETURN 0; END IF;
    SELECT * INTO cur_ver FROM published_version WHERE id = cur_pub.published_version_id;
    effective_policy_id := COALESCE(cur_pub.reader_policy_id, cur_ver.reader_policy_id);
    IF effective_policy_id IS NULL THEN RETURN 0; END IF;

    WITH eligible_maintainers AS (
        -- Active Owner Department members authorized under current Target Readers (Decision #2).
        -- Eligible Original/current authors in Owner Department + Target Readers are already included here;
        -- excluded or transferred-out authors never receive unauthorized handoff notices.
        SELECT DISTINCT dm.membership_id
          FROM department_membership dm
          JOIN department dep
            ON dep.id = dm.department_id
           AND dep.organization_id = org
           AND dep.status = 'ACTIVE'
          JOIN membership m
            ON m.id = dm.membership_id
           AND m.organization_id = org
           AND m.status = 'ACTIVE'
          JOIN account a
            ON a.id = m.account_id
           AND a.status = 'ACTIVE'
          LEFT JOIN reader_policy rp ON rp.id = effective_policy_id
         WHERE dm.department_id = doc.owner_department_id
           AND dm.status = 'ACTIVE'
           AND dm.membership_id <> actor
           AND (
               rp.mode = 'ORGANIZATION'
               OR (rp.mode = 'DEPARTMENT' AND EXISTS (
                   SELECT 1 FROM department_membership rdm
                     JOIN department rdep ON rdep.id = rdm.department_id AND rdep.status = 'ACTIVE'
                    WHERE rdm.membership_id = m.id
                      AND rdm.department_id = rp.department_id
                      AND rdm.status = 'ACTIVE'
               ))
               OR (rp.mode = 'SELECTED_MEMBERS' AND EXISTS (
                   SELECT 1 FROM policy_reader pr
                    WHERE pr.reader_policy_id = rp.id
                      AND pr.membership_id = m.id
               ))
           )
    ), inserted AS (
        INSERT INTO notification (
            id, organization_id, recipient_id, event_key, event_type, resource_type, resource_id, message
        )
        SELECT gen_random_uuid(), org, em.membership_id,
               'maintenance:handoff:' || p_key, 'MAINTENANCE_CASE_UPDATED', 'DOCUMENT', doc.id,
               btrim(p_message)
          FROM eligible_maintainers em
        ON CONFLICT (event_key, recipient_id) DO NOTHING
        RETURNING id AS notification_id, organization_id
    )
    INSERT INTO notification_outbox (notification_id, organization_id)
    SELECT notification_id, organization_id FROM inserted;

    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
END;
$function$;
REVOKE ALL ON FUNCTION arden.notify_owner_department_handoff(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.notify_owner_department_handoff(uuid, text, text) TO arden_runtime;

-- 15. Route RENEWAL requests to the live Owner Department after explicit transfer (ADR 0044 Decision #5).
-- Already part of the reviewed baseline SECURITY DEFINER inventory from 0092.
CREATE OR REPLACE FUNCTION arden.request_publication_renewal(p_document_id uuid, p_expiration_date date, p_reason text, p_request_id uuid)
 RETURNS TABLE(outcome text, submission_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
    actor uuid := governance_actor_membership(NULLIF(current_setting('arden.organization_id', true), '')::uuid);
    current_row record;
    released review_submission%ROWTYPE;
    replay review_submission%ROWTYPE;
    on_behalf boolean;
    created uuid;
    today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
    IF actor IS NULL OR p_request_id IS NULL THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid; RETURN; END IF;
    SELECT s.* INTO replay FROM review_submission s
     WHERE s.submitted_by_id = actor AND s.submit_request_id = p_request_id;
    IF FOUND THEN
        RETURN QUERY SELECT CASE WHEN replay.document_id = p_document_id AND replay.request_type = 'RENEWAL'
            THEN 'REPLAYED' ELSE 'PENDING' END, replay.id AS submission_id;
        RETURN;
    END IF;
    IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
        RETURN QUERY SELECT 'INVALID_REASON'::text, NULL::uuid; RETURN;
    END IF;
    PERFORM 1 FROM company_document d WHERE d.id = p_document_id AND d.organization_id = org
        AND d.status = 'ACTIVE' FOR UPDATE;
    IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid; RETURN; END IF;
    SELECT g.*, publication_expiration_date(g.published_version_id, pv.metadata) AS expires_on
      INTO current_row
      FROM governance_current_publication g
      JOIN published_version pv ON pv.id = g.published_version_id
     WHERE g.shared_draft_id = p_document_id AND g.organization_id = org;
    IF NOT FOUND OR current_row.submission_id IS NULL THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid; RETURN;
    END IF;
    on_behalf := current_row.submitted_by_membership_id IS DISTINCT FROM actor;
    IF on_behalf AND NOT (governance_is_org_admin(actor, org)
        OR governance_is_responsible_reviewer(actor, org, current_row.responsible_department_id, current_row.reader_mode)) THEN
        RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid; RETURN;
    END IF;
    IF current_row.expires_on IS NULL THEN RETURN QUERY SELECT 'NOT_RENEWABLE'::text, NULL::uuid; RETURN; END IF;
    IF on_behalf AND renewal_member_active(current_row.submitted_by_membership_id)
       AND current_row.expires_on > today + 7 THEN
        RETURN QUERY SELECT 'NOT_YET'::text, NULL::uuid; RETURN;
    END IF;
    IF p_expiration_date IS NOT NULL AND p_expiration_date <= today THEN
        RETURN QUERY SELECT 'INVALID_DATE'::text, NULL::uuid; RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM review_submission c WHERE c.document_id = p_document_id
                 AND c.request_type = 'RENEWAL' AND c.status = 'PENDING_REVIEW') THEN
        RETURN QUERY SELECT 'PENDING'::text, NULL::uuid; RETURN;
    END IF;
    SELECT s.* INTO STRICT released FROM review_submission s WHERE s.id = current_row.submission_id;
    INSERT INTO review_submission (organization_id, document_id, working_version_id, snapshot_version_no,
        submitted_by_id, target_scope, target_department_id, owner_department_id, title,
        classification, policy_version, review_rule, file_uri, mime_type,
        content_hash, submit_request_id, request_type, request_reason, target_published_version_id,
        renewal_valid_until, on_behalf_of_author, author_response_deadline)
    VALUES (released.organization_id, released.document_id, released.working_version_id,
        released.snapshot_version_no, actor, released.target_scope,
        CASE WHEN released.target_scope = 'DEPARTMENT' THEN current_row.responsible_department_id ELSE NULL END,
        current_row.responsible_department_id, released.title, released.classification, released.policy_version, released.review_rule,
        released.file_uri, released.mime_type, released.content_hash, p_request_id, 'RENEWAL', btrim(p_reason),
        current_row.published_version_id, p_expiration_date, on_behalf,
        CASE WHEN on_behalf AND renewal_member_active(current_row.submitted_by_membership_id)
             THEN LEAST(now() + interval '3 days', ((current_row.expires_on + 1)::timestamp AT TIME ZONE 'UTC')) END)
    RETURNING review_submission.id AS submission_id INTO created;
    INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (org, actor, 'KNOWLEDGE_CHANGE_REQUESTED', 'SUCCESS', jsonb_build_object('submissionId', created,
        'draftId', p_document_id, 'requestType', 'RENEWAL', 'publishedVersionId', current_row.published_version_id,
        'expirationDate', p_expiration_date, 'onBehalfOfAuthor', on_behalf, 'requestedBy', actor));
    IF on_behalf AND renewal_member_active(current_row.submitted_by_membership_id) THEN
        WITH notice AS (
            INSERT INTO notification (organization_id, recipient_id, event_key, event_type,
                resource_type, resource_id, publication_title, shared_by_name, request_reason)
            VALUES (org, current_row.submitted_by_membership_id, 'renewal:' || created::text || ':author',
                'PUBLICATION_RENEWAL_ON_BEHALF', 'DOCUMENT', p_document_id, current_row.title,
                renewal_member_name(actor), btrim(p_reason))
            ON CONFLICT (event_key, recipient_id) DO NOTHING
            RETURNING id AS notification_id)
        INSERT INTO notification_outbox (notification_id, organization_id)
        SELECT notice.notification_id, org FROM notice;
    END IF;
    RETURN QUERY SELECT 'REQUESTED'::text, created;
END;
$function$;

-- 16. Align approved READER_CHANGE share notices with newly authorized requesters (Owner Department
--     maintainers, IAM_DOCUMENT_GOVERNANCE, and Root — ADR 0044 Decision #5).
-- Already part of the reviewed baseline SECURITY DEFINER inventory from 0061/0092.
CREATE OR REPLACE FUNCTION arden.notify_arden_publication_share()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    share_submission_id uuid;
    author_membership_id uuid;
    publication_title text;
    shared_by_name text;
    share_notification_type text;
    recipient record;
    inserted_notification_id uuid;
BEGIN
    -- This function runs only for an existing publication whose approved reader selection changed.
    IF TG_OP <> 'UPDATE'
       OR OLD.published_version_id IS DISTINCT FROM NEW.published_version_id
       OR OLD.reader_policy_id IS NOT DISTINCT FROM NEW.reader_policy_id THEN
        RETURN NEW;
    END IF;

    -- apply_publication_change updates this pointer inside the review-decision transaction. Resolve
    -- the exact approved request. The new selection determines whether it is a personal or group share.
    SELECT s.id AS submission_id, s.submitted_by_id AS submitted_by_membership_id, pv.title,
           CASE
               WHEN iam_membership_has_permission(author.id, s.organization_id, 'ROOT') THEN 'Root'
               ELSE COALESCE(NULLIF(btrim(ua.full_name), ''), 'A colleague')
           END,
           CASE WHEN rs.mode = 'SELECTED_MEMBERS'
                THEN 'DOCUMENT_SHARED_PERSONAL' ELSE 'DOCUMENT_SHARED_GROUP' END
      INTO share_submission_id, author_membership_id, publication_title, shared_by_name, share_notification_type
      FROM review_submission s
      JOIN company_document d ON d.id = s.document_id
                             AND d.organization_id = s.organization_id
      JOIN membership author ON author.id = s.submitted_by_id
                            AND author.organization_id = s.organization_id
      JOIN account ua ON ua.id = author.account_id
      JOIN published_version pv ON pv.id = s.target_published_version_id
                               AND pv.document_id = s.document_id
      JOIN reader_policy rs ON rs.id = s.approved_reader_policy_id
                           AND rs.organization_id = s.organization_id
     WHERE s.organization_id = NEW.organization_id
       AND s.document_id = NEW.document_id
       AND s.request_type = 'READER_CHANGE'
       AND s.status = 'APPROVED'
       AND s.target_published_version_id = NEW.published_version_id
       AND s.approved_reader_policy_id = NEW.reader_policy_id
     ORDER BY s.submitted_at DESC, s.id DESC
     LIMIT 1;
    IF NOT FOUND THEN RETURN NEW; END IF;

    FOR recipient IN
        SELECT om.id AS membership_id
          FROM membership om
          JOIN account recipient_account ON recipient_account.id = om.account_id
                                        AND recipient_account.status = 'ACTIVE'
          JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
         WHERE om.organization_id = NEW.organization_id
           AND om.status = 'ACTIVE'
           AND om.id <> author_membership_id
           AND om.id IN (
               SELECT reader_mode_memberships(NEW.organization_id, rs.mode, rs.department_id, rs.id)
                 FROM reader_policy rs
                WHERE rs.id = NEW.reader_policy_id
                  AND rs.organization_id = NEW.organization_id)
         ORDER BY om.id
    LOOP
        inserted_notification_id := NULL;
        INSERT INTO notification (organization_id, recipient_id, event_key,
            event_type, resource_type, resource_id, publication_title, shared_by_name)
        VALUES (NEW.organization_id, recipient.membership_id,
            'publication:' || NEW.published_version_id::text || ':shared:' || share_submission_id::text,
            share_notification_type, 'PUBLICATION', NEW.published_version_id, publication_title, shared_by_name)
        ON CONFLICT (event_key, recipient_id) DO NOTHING
        RETURNING id AS notification_id INTO inserted_notification_id;
        IF inserted_notification_id IS NOT NULL THEN
            INSERT INTO notification_outbox (notification_id, organization_id)
            VALUES (inserted_notification_id, NEW.organization_id);
        END IF;
    END LOOP;
    RETURN NEW;
END;
$function$;
