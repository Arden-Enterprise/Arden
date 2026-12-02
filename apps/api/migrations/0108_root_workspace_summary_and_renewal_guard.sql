-- Root workspace (docs/features/root-workspace/SPEC.md, decision 0041). Forward-only, no new table.
--
-- 1. arden_system.list_root_organizations returns the summary the Root workspace landing shows
--    (RW-AC1): active members other than Root, active departments, pending reviews not authored
--    by Root, unread notices addressed to Root, and IAM admins (the list_iam_admins rule). The
--    first four columns are unchanged for the existing system-auth caller.
-- 2. Root's renewal on the author's behalf is refused in PostgreSQL while another active IAM
--    admin holds Document governance (F05-AC9, RW-AC10), matching Core
--    renewalAuthorizedWithoutAdmin. The guard is a BEFORE INSERT trigger on review_submission, so
--    request_publication_renewal and any direct insert are covered; a replay creates nothing.
-- 3. Root is named "Root" in renewal names, review author names and publication author names,
--    matching admin_notice_name (0104), instead of its synthetic sign-in address or no name.
--
-- Apply as the trusted superuser. Replaced routines keep their owners and grants; the
-- arden_system routine stays superuser-owned (REVIEWED_SYSTEM_DEFINERS).

DROP FUNCTION arden_system.list_root_organizations(uuid);
CREATE FUNCTION arden_system.list_root_organizations(p_admin_id uuid)
RETURNS TABLE (organization_id uuid, name text, status text, created_at timestamptz,
               member_count integer, department_count integer, pending_review_count integer,
               unread_notice_count integer, iam_admin_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM arden_system.administrator a WHERE a.id = p_admin_id AND a.status = 'ACTIVE') THEN
        RAISE EXCEPTION 'Root access needs an active administrator' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT o.id, o.name, o.status, o.created_at,
           (SELECT count(*)::integer FROM arden.membership m
             WHERE m.organization_id = o.id AND m.status = 'ACTIVE'
               AND NOT iam_membership_has_permission(m.id, o.id, 'ROOT')),
           (SELECT count(*)::integer FROM arden.department d
             WHERE d.organization_id = o.id AND d.status = 'ACTIVE'),
           (SELECT count(*)::integer FROM arden.review_submission s
             WHERE s.organization_id = o.id AND s.status = 'PENDING_REVIEW'
               AND NOT iam_membership_has_permission(s.submitted_by_id, o.id, 'ROOT')),
           (SELECT count(*)::integer FROM arden.notification n
             WHERE n.organization_id = o.id AND n.read_at IS NULL
               AND iam_membership_has_permission(n.recipient_id, o.id, 'ROOT')),
           (SELECT count(*)::integer FROM arden.membership m
             WHERE m.organization_id = o.id AND m.status = 'ACTIVE'
               AND org_admin_marker_held(m.id, o.id)
               AND NOT iam_membership_has_permission(m.id, o.id, 'ROOT'))
      FROM arden.organization o
     ORDER BY o.name, o.id;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.list_root_organizations(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.list_root_organizations(uuid) TO arden_system_auth;

-- Root may renew on the author's behalf only while no other active IAM admin holds Document governance.
CREATE FUNCTION arden.guard_root_renewal_on_behalf()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF iam_membership_has_permission(NEW.submitted_by_id, NEW.organization_id, 'ROOT')
       AND EXISTS (SELECT 1 FROM membership m JOIN account a ON a.id = m.account_id AND a.status = 'ACTIVE'
                    WHERE m.organization_id = NEW.organization_id AND m.status = 'ACTIVE'
                      AND m.id <> NEW.submitted_by_id
                      AND org_admin_marker_held(m.id, m.organization_id)
                      AND iam_membership_has_permission(m.id, m.organization_id, 'IAM_DOCUMENT_GOVERNANCE')) THEN
        RAISE EXCEPTION 'An IAM admin with Document governance renews on the author''s behalf'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION arden.guard_root_renewal_on_behalf() FROM PUBLIC;
CREATE TRIGGER trg_guard_root_renewal_on_behalf BEFORE INSERT ON arden.review_submission
FOR EACH ROW WHEN (NEW.request_type = 'RENEWAL' AND NEW.on_behalf_of_author)
EXECUTE FUNCTION arden.guard_root_renewal_on_behalf();

CREATE OR REPLACE FUNCTION arden.renewal_member_name(p_membership_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT CASE WHEN iam_membership_has_permission(om.id, om.organization_id, 'ROOT') THEN 'Root'
                ELSE COALESCE(NULLIF(btrim(ua.full_name), ''), 'A colleague') END
      FROM membership om JOIN account ua ON ua.id = om.account_id
     WHERE om.id = p_membership_id
$function$;

CREATE OR REPLACE FUNCTION arden.review_submission_authors(p_submission_ids uuid[])
 RETURNS TABLE(submission_id uuid, display_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT s.id AS submission_id,
           CASE WHEN iam_membership_has_permission(author.id, s.organization_id, 'ROOT') THEN 'Root'
                ELSE COALESCE(NULLIF(btrim(ua.full_name), ''), ua.email) END
      FROM review_submission s
      JOIN membership author ON author.id = s.submitted_by_id
      JOIN account ua ON ua.id = author.account_id
      JOIN membership actor
        ON actor.organization_id = s.organization_id AND actor.status = 'ACTIVE'
       AND actor.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
     WHERE s.id = ANY(p_submission_ids)
       AND cardinality(p_submission_ids) <= 200
       AND s.working_version_id IS NOT NULL
       AND s.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND (EXISTS (SELECT 1 FROM role_assignment ra
               JOIN role r ON r.id = ra.role_id AND r.code = 'ORG_ADMIN' AND r.is_system AND r.status = 'ACTIVE'
               JOIN access_scope scope ON scope.id = ra.access_scope_id
                AND scope.organization_id = s.organization_id AND scope.scope = 'ORGANIZATION'
                AND scope.status = 'ACTIVE'
              WHERE ra.membership_id = actor.id AND ra.status = 'ACTIVE'
                AND ra.valid_from <= now() AND (ra.valid_until IS NULL OR ra.valid_until > now()))
         OR EXISTS (SELECT 1 FROM review_decision rd
              WHERE rd.review_submission_id = s.id AND rd.is_snapshot_review
                AND rd.reviewer_id = actor.id)
         OR (s.status = 'PENDING_REVIEW'
             AND actor_has_review_scope(s.organization_id, s.owner_department_id,
                 s.classification, s.target_scope, s.review_rule)));
$function$;

CREATE OR REPLACE FUNCTION arden.list_publication_author_names(p_published_version_ids uuid[])
 RETURNS TABLE(published_version_id uuid, author_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT named.published_version_id, named.author_name
      FROM (SELECT g.published_version_id,
                   CASE WHEN iam_membership_has_permission(om.id, g.organization_id, 'ROOT') THEN 'Root'
                        ELSE NULLIF(btrim(ua.full_name), '') END AS author_name
              FROM governance_current_publication g
              JOIN membership om ON om.id = g.submitted_by_membership_id AND om.status = 'ACTIVE'
              JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
             WHERE g.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
               AND cardinality(p_published_version_ids) <= 1000
               AND g.published_version_id = ANY(p_published_version_ids)
               AND g.published_version_id IN (SELECT eligible_ai_publications())) named
     WHERE named.author_name IS NOT NULL
$function$;
