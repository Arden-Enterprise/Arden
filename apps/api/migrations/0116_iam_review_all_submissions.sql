SET search_path TO arden, public;

-- Decision 0048 (refines 0041 "Decide submissions" for IAM admins):
--   * Review all submissions is a seventh IAM admin permission (IAM_REVIEW_ALL), toggled by Root and off by default.
--   * An IAM admin holding it sees and decides other people's pending submissions of every request type, in every
--     department and organization-wide, without a reviewer grant.
--   * It never covers the admin's own submissions: those still need Self-approval (0043), checked first.
--   * It also acts as every reviewer grant for published documents (see the second half of this file).
-- actor_has_review_scope is the single database answer to "does this actor review this submission", used by the
-- reviewer read/update/decision policies, validate_review_decision, enforce_flow2_review_outcome,
-- publication_change_target_state and the reviewer helper routines, so extending it covers every review path.
-- No table is added; one invoker helper (iam_review_all_held) is. The permission is one more system role with
-- exactly one permission (0096/0109 pattern).
-- The role_assignment insert/update policies keep their explicit code list, so only Root's reviewed
-- set_iam_admin_permissions routine assigns the role; an IAM admin cannot give it to themselves (0041 B2).
-- Operator-class: apply as the trusted superuser like 0109. Replaced routines keep their owners and grants;
-- no SECURITY DEFINER owner changes and no new definer routine.

INSERT INTO permission (code, resource_type, action, description) VALUES
    ('ORG_REVIEW_ALL_SUBMISSIONS', 'ORGANIZATION', 'REVIEW_ALL_SUBMISSIONS',
     'Decide other members'' submissions in every department without a reviewer grant')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role (organization_id, code, name, description, is_system) VALUES
    (NULL, 'IAM_REVIEW_ALL', 'IAM: Review all submissions',
     'Decide other members'' submissions in every department without a reviewer grant', true)
ON CONFLICT (code) WHERE organization_id IS NULL DO NOTHING;

INSERT INTO role_permission (role_id, permission_id)
SELECT r.id, p.id
  FROM role r JOIN permission p ON p.code = 'ORG_REVIEW_ALL_SUBMISSIONS'
 WHERE r.code = 'IAM_REVIEW_ALL' AND r.organization_id IS NULL AND r.is_system
ON CONFLICT DO NOTHING;

-- The 0092 body of actor_has_review_scope, plus an active IAM admin (ORG_ADMIN marker) holding IAM_REVIEW_ALL in
-- the current organization. Own-submission exclusion stays with the callers, as before.
CREATE OR REPLACE FUNCTION arden.actor_has_review_scope(p_organization_id uuid, p_department_id uuid, p_classification text, p_target_scope text, p_review_rule text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
       AND (EXISTS (
           SELECT 1 FROM reviewer_grant g
             JOIN membership om ON om.id = g.reviewer_id
             JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
             JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
             LEFT JOIN department d ON d.id = g.department_id AND d.organization_id = g.organization_id
            WHERE om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
              AND om.status = 'ACTIVE' AND om.organization_id = p_organization_id
              AND g.organization_id = p_organization_id
              AND g.status = 'ACTIVE' AND g.valid_from <= now()
              AND (g.valid_until IS NULL OR g.valid_until > now())
              AND p_classification = ANY(g.classifications)
              AND (p_classification <> 'RESTRICTED' OR g.level IN ('SPECIALIST', 'SENIOR'))
              AND (
                (g.scope = 'ORGANIZATION' AND (p_target_scope = 'ORGANIZATION' OR p_target_scope IS NULL))
                OR (g.scope = 'DEPARTMENT' AND g.department_id = p_department_id AND d.status = 'ACTIVE'
                    AND (p_target_scope = 'DEPARTMENT' OR p_target_scope IS NULL
                         OR (p_target_scope = 'ORGANIZATION' AND p_review_rule = 'LEGACY'
                             AND g.level IN ('SPECIALIST', 'SENIOR'))))
              )
       ) OR EXISTS (
           -- Decision 0048: an IAM admin with Review all submissions reviews every department without a grant.
           SELECT 1 FROM membership om
             JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
             JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
            WHERE om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
              AND om.status = 'ACTIVE' AND om.organization_id = p_organization_id
              AND org_admin_marker_held(om.id, p_organization_id)
              AND iam_membership_has_permission(om.id, p_organization_id, 'IAM_REVIEW_ALL')
       ));
$function$;

-- The 0109 body of set_iam_admin_permissions, also accepting the Review all submissions role code.
CREATE OR REPLACE FUNCTION arden_system.set_iam_admin_permissions(p_admin_id uuid, p_organization_id uuid,
    p_membership_id uuid, p_permissions text[], p_request_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    root_membership uuid;
    v_scope_id uuid;
    wanted text[];
BEGIN
    IF EXISTS (SELECT 1 FROM unnest(p_permissions) code WHERE code NOT IN ('IAM_MEMBERS', 'IAM_DEPARTMENTS',
        'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING', 'IAM_SELF_APPROVAL', 'IAM_REVIEW_ALL')) THEN
        RAISE EXCEPTION 'Unknown IAM permission' USING ERRCODE = '22023';
    END IF;
    root_membership := arden_system.provision_root_membership(p_admin_id, p_organization_id);
    IF p_membership_id = root_membership OR NOT EXISTS (SELECT 1 FROM arden.membership m
        JOIN arden.account a ON a.id = m.account_id AND a.status = 'ACTIVE'
        WHERE m.id = p_membership_id AND m.organization_id = p_organization_id AND m.status = 'ACTIVE') THEN
        RETURN false;
    END IF;
    SELECT id INTO STRICT v_scope_id FROM arden.access_scope
     WHERE organization_id = p_organization_id AND scope = 'ORGANIZATION' AND department_id IS NULL AND status = 'ACTIVE'
     ORDER BY created_at LIMIT 1;
    wanted := CASE WHEN cardinality(p_permissions) = 0 THEN ARRAY[]::text[]
                   ELSE ARRAY(SELECT DISTINCT unnest(p_permissions)) || ARRAY['ORG_ADMIN'] END;
    -- An assignment outside its validity window grants nothing even while marked ACTIVE: retire it so the wanted
    -- roles are granted afresh rather than reported as already held.
    UPDATE arden.role_assignment ra SET status = 'REVOKED'
      FROM arden.role r
     WHERE r.id = ra.role_id AND ra.membership_id = p_membership_id AND ra.status = 'ACTIVE'
       AND r.is_system AND r.organization_id IS NULL
       AND (r.code = 'ORG_ADMIN' OR r.code LIKE 'IAM\_%')
       AND (NOT r.code = ANY (wanted) OR ra.valid_from > now() OR (ra.valid_until IS NOT NULL AND ra.valid_until <= now()));
    INSERT INTO arden.role_assignment (membership_id, role_id, access_scope_id)
    SELECT p_membership_id, r.id, v_scope_id FROM arden.role r
     WHERE r.organization_id IS NULL AND r.is_system AND r.status = 'ACTIVE' AND r.code = ANY (wanted)
       AND NOT EXISTS (SELECT 1 FROM arden.role_assignment existing
                        WHERE existing.membership_id = p_membership_id AND existing.role_id = r.id
                          AND existing.access_scope_id = v_scope_id AND existing.status = 'ACTIVE');
    INSERT INTO arden.audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES (p_organization_id, root_membership, 'IAM_ADMIN_PERMISSIONS_SET', 'SUCCESS',
            jsonb_build_object('membershipId', p_membership_id, 'permissions', to_jsonb(p_permissions),
                               'requestId', p_request_id));
    RETURN true;
END;
$$;

-- Decision 0048 (maintainer, 2026-12-04): Review all submissions covers everything a reviewer grant covers, not only
-- pending submissions: the 0023 responsible-reviewer view, problem reports, renewal on the author's behalf and expiry
-- reminders, Flow 4 maintenance review and assignment, and the Graph monitor. Each check below already asks "does
-- this member hold a matching grant"; it now also passes for an IAM admin holding IAM_REVIEW_ALL.

-- Invoker helper: the member is an active IAM admin (ORG_ADMIN marker) holding Review all submissions.
CREATE FUNCTION arden.iam_review_all_held(p_membership_id uuid, p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_membership_id IS NOT NULL
       AND org_admin_marker_held(p_membership_id, p_organization_id)
       AND iam_membership_has_permission(p_membership_id, p_organization_id, 'IAM_REVIEW_ALL')
$function$;
REVOKE ALL ON FUNCTION arden.iam_review_all_held(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.iam_review_all_held(uuid, uuid) TO arden_runtime;

-- The current body of governance_is_responsible_reviewer (responsible view, reports, renewal, expiry reminders).
CREATE OR REPLACE FUNCTION arden.governance_is_responsible_reviewer(p_membership_id uuid, p_organization_id uuid, p_department_id uuid, p_reader_mode text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_membership_id IS NOT NULL AND (EXISTS (SELECT 1 FROM reviewer_grant g
     WHERE g.organization_id = p_organization_id AND g.reviewer_id = p_membership_id
       AND g.status = 'ACTIVE' AND g.valid_from <= now() AND (g.valid_until IS NULL OR g.valid_until > now())
       AND ((p_reader_mode = 'ORGANIZATION' AND g.scope = 'ORGANIZATION')
         OR (p_reader_mode <> 'ORGANIZATION' AND g.scope = 'DEPARTMENT' AND g.department_id = p_department_id)))
       OR iam_review_all_held(p_membership_id, p_organization_id))
$function$;

-- The current body of maintenance_reviewer_covers (Flow 4 review, case visibility and assignment).
CREATE OR REPLACE FUNCTION arden.maintenance_reviewer_covers(p_membership_id uuid, p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT p_membership_id IS NOT NULL AND (EXISTS (
        SELECT 1
          FROM published_version pv
          JOIN company_document d ON d.id = pv.document_id
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
          JOIN membership om ON om.id = p_membership_id
           AND om.organization_id = d.organization_id AND om.status = 'ACTIVE'
          JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
          JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
          JOIN reviewer_grant g ON g.reviewer_id = om.id AND g.organization_id = d.organization_id
          LEFT JOIN department dep ON dep.id = g.department_id AND dep.organization_id = g.organization_id
         WHERE pv.id = p_version_id
           AND g.status = 'ACTIVE' AND g.valid_from <= now() AND (g.valid_until IS NULL OR g.valid_until > now())
           AND pv.classification = ANY(g.classifications)
           AND (pv.classification <> 'RESTRICTED' OR g.level IN ('SPECIALIST', 'SENIOR'))
           AND CASE WHEN maintenance_version_reader_mode(pv.id) = 'ORGANIZATION'
                    THEN g.scope = 'ORGANIZATION'
                    ELSE g.scope = 'DEPARTMENT' AND g.department_id = pv.owner_department_id
                         AND dep.status = 'ACTIVE' END
    ) OR EXISTS (
        SELECT 1
          FROM published_version pv
          JOIN company_document d ON d.id = pv.document_id
           AND d.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
          JOIN membership om ON om.id = p_membership_id
           AND om.organization_id = d.organization_id AND om.status = 'ACTIVE'
          JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
          JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
         WHERE pv.id = p_version_id
           AND iam_review_all_held(om.id, d.organization_id)
    ));
$function$;

-- The current body of list_maintenance_eligible_reviewers: a Review all admin is an assignable reviewer too.
CREATE OR REPLACE FUNCTION arden.list_maintenance_eligible_reviewers(p_version_id uuid)
 RETURNS TABLE(membership_id uuid, display_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE
    org uuid := NULLIF(current_setting('arden.organization_id', true), '')::uuid;
BEGIN
    IF NOT governance_is_org_admin(governance_actor_membership(org), org) THEN RETURN; END IF;
    RETURN QUERY
    SELECT om.id AS membership_id, COALESCE(NULLIF(btrim(ua.full_name), ''), ua.email)
      FROM membership om
      JOIN account ua ON ua.id = om.account_id
     WHERE om.organization_id = org
       AND NOT iam_membership_has_permission(om.id, org, 'ROOT')
       AND (EXISTS (SELECT 1 FROM reviewer_grant g WHERE g.reviewer_id = om.id AND g.organization_id = org)
            OR iam_review_all_held(om.id, org))
       AND maintenance_reviewer_covers(om.id, p_version_id)
       AND NOT EXISTS (SELECT 1 FROM published_version pv WHERE pv.id = p_version_id AND pv.author_id = om.id)
     ORDER BY 2, 1;
END;
$function$;

-- The current body of organization_has_active_reviewer_grant: an active Review all admin also reviews
-- organization-wide submissions, so they are available.
CREATE OR REPLACE FUNCTION arden.organization_has_active_reviewer_grant(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM membership caller
        JOIN account caller_user ON caller_user.id = caller.account_id
          AND caller_user.status = 'ACTIVE'
        JOIN organization o ON o.id = caller.organization_id AND o.status = 'ACTIVE'
        WHERE caller.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
          AND caller.organization_id = p_organization_id
          AND caller.status = 'ACTIVE')
      AND (EXISTS (
        SELECT 1 FROM reviewer_grant g
        JOIN membership reviewer
          ON reviewer.id = g.reviewer_id
         AND reviewer.organization_id = g.organization_id
         AND reviewer.status = 'ACTIVE'
        JOIN account reviewer_user ON reviewer_user.id = reviewer.account_id
         AND reviewer_user.status = 'ACTIVE'
        WHERE g.organization_id = p_organization_id
          AND g.scope = 'ORGANIZATION'
          AND g.status = 'ACTIVE'
          AND g.valid_from <= now()
          AND (g.valid_until IS NULL OR g.valid_until > now()))
      OR EXISTS (
        SELECT 1 FROM membership reviewer
        JOIN account reviewer_user ON reviewer_user.id = reviewer.account_id
         AND reviewer_user.status = 'ACTIVE'
        WHERE reviewer.organization_id = p_organization_id
          AND reviewer.status = 'ACTIVE'
          AND iam_review_all_held(reviewer.id, p_organization_id)));
$function$;

-- The 0114 body of list_graph_monitor_documents: a Review all admin is a disjoint reviewer of every document they
-- did not author and may renew it, like a matching grant.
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
               ) AS is_admin,
               -- Decision 0048: Review all submissions acts as every reviewer grant.
               iam_review_all_held(actor.actor_membership_id, actor.org_id) AS review_all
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
               ctx.review_all,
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
               ((ctx.review_all OR EXISTS (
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
               )) AND c.author_membership_id IS DISTINCT FROM ctx.actor_membership_id) AS is_disjoint_reviewer,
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
                   OR r.review_all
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
