SET search_path TO arden, public;

-- Decision 0041 B1: no administrator decides their own submission, of any
-- request type, even with a matching reviewer grant. Ordinary reviewers keep
-- decision 0033 self-approval. The body is the 0092 definition plus the B1 check.
CREATE OR REPLACE FUNCTION arden.validate_review_decision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE submission_row record; reviewer_org uuid; is_org_admin boolean; author_window record; author_decides boolean;
BEGIN
    SELECT s.submitted_by_id AS submitted_by_membership_id, s.organization_id, s.working_version_id AS shared_draft_version_id,
           s.content_hash, s.owner_department_id AS responsible_department_id, s.classification,
           s.target_scope AS target_scope_type, s.review_rule
      INTO STRICT submission_row FROM review_submission s WHERE s.id = NEW.review_submission_id;
    SELECT organization_id INTO STRICT reviewer_org FROM membership
     WHERE id = NEW.reviewer_id;
    is_org_admin := governance_is_org_admin(governance_actor_membership(reviewer_org), reviewer_org);
    IF reviewer_org IS DISTINCT FROM submission_row.organization_id THEN
        RAISE EXCEPTION 'Reviewer authority does not cover this submission' USING ERRCODE = '23514';
    END IF;
    IF is_org_admin AND NEW.reviewer_id = submission_row.submitted_by_membership_id THEN
        RAISE EXCEPTION 'An administrator cannot decide their own submission' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO author_window FROM renewal_author_window(NEW.review_submission_id);
    author_decides := FOUND AND author_window.author_active
        AND author_window.author_membership_id = NEW.reviewer_id;
    IF FOUND AND author_window.author_active AND NOT author_decides AND now() < author_window.window_until THEN
        RAISE EXCEPTION 'The author decides this renewal first' USING ERRCODE = 'AR032';
    END IF;
    IF submission_row.shared_draft_version_id IS NOT NULL THEN
        IF NOT NEW.is_snapshot_review
            OR NEW.working_version_id IS DISTINCT FROM submission_row.shared_draft_version_id
            OR NEW.content_hash IS DISTINCT FROM submission_row.content_hash
            OR (NOT is_org_admin AND NOT author_decides AND NOT actor_has_review_scope(submission_row.organization_id,
                submission_row.responsible_department_id, submission_row.classification,
                submission_row.target_scope_type, submission_row.review_rule)) THEN
            RAISE EXCEPTION 'Review decision does not match a live authorized snapshot' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

-- Decision 0041 B2: review authority for an administrator comes from another
-- administrator. Grants are only inserted or deactivated, so an insert check
-- covers every new grant; existing rows are left as they are.
CREATE FUNCTION arden.reject_self_reviewer_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'arden', 'pg_temp'
AS $function$
BEGIN
    IF NEW.reviewer_id = NEW.granted_by_id THEN
        RAISE EXCEPTION 'An administrator cannot grant review permission to themselves' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_reviewer_grant_no_self_grant BEFORE INSERT ON reviewer_grant
    FOR EACH ROW EXECUTE FUNCTION arden.reject_self_reviewer_grant();
