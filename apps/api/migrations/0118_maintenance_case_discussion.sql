-- Keep the existing case ledger and legacy history wire format. New rows carry
-- their discussion body separately from the history label.
ALTER TABLE arden.case_event ADD COLUMN details jsonb;
GRANT INSERT (details) ON arden.case_event TO arden_runtime;

ALTER TABLE arden.case_event ADD CONSTRAINT ck_case_event_details CHECK (
    details IS NULL OR (
        event_type = 'MESSAGE'
        AND jsonb_typeof(details) = 'object'
        AND CASE details->>'kind'
            WHEN 'COMMENT' THEN COALESCE(
                details->>'audience' IN ('REPORTER', 'REVIEWER')
                AND visibility = CASE details->>'audience' WHEN 'REPORTER' THEN 'PUBLIC' ELSE 'REVIEWER' END
                AND jsonb_typeof(details->'body') = 'string'
                AND length(btrim(details->>'body')) BETWEEN 1 AND 2000,
                false)
            WHEN 'PUBLICATION_LINK' THEN visibility = 'REVIEWER'
            WHEN 'OWNER_HANDOFF' THEN visibility = 'REVIEWER'
            ELSE false
        END
    )
);

-- This caller-scoped predicate runs with the existing case RLS and grants.
CREATE FUNCTION arden.maintenance_discussion_visible(
    p_case_id uuid, p_organization_id uuid, p_audience text
) RETURNS boolean
LANGUAGE sql STABLE SET search_path = arden, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM maintenance_case c
        CROSS JOIN LATERAL (SELECT maintenance_actor_membership(c.organization_id) AS id) AS actor
        WHERE c.id = p_case_id AND c.organization_id = p_organization_id AND actor.id IS NOT NULL
          AND p_audience IN ('REPORTER', 'REVIEWER')
          AND (
              (c.assignee_id = actor.id AND c.reporter_id IS DISTINCT FROM actor.id
               AND maintenance_actor_can_review_version(c.published_version_id))
              OR (p_audience = 'REPORTER' AND c.reporter_id = actor.id
                  AND c.published_version_id IN (SELECT publication_history_access_ids(c.document_id)))
          )
    )
$$;
REVOKE ALL ON FUNCTION arden.maintenance_discussion_visible(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden.maintenance_discussion_visible(uuid, uuid, text) TO arden_runtime;

CREATE POLICY maintenance_discussion_read ON arden.case_event
AS RESTRICTIVE FOR SELECT TO arden_runtime
USING (
    details->>'kind' IS DISTINCT FROM 'COMMENT'
    OR arden.maintenance_discussion_visible(case_id, organization_id, details->>'audience')
);

CREATE POLICY maintenance_discussion_write ON arden.case_event
AS RESTRICTIVE FOR INSERT TO arden_runtime
WITH CHECK (
    details->>'kind' IS DISTINCT FROM 'COMMENT'
    OR (actor_id = arden.maintenance_actor_membership(organization_id)
        AND arden.maintenance_discussion_visible(case_id, organization_id, details->>'audience'))
);
