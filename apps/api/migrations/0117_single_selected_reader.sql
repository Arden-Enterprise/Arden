SET search_path TO arden, public;

-- Decision 0049: Selected Members may name a single reader (1-100 instead of 2-100).
--   * Direct sharing (0034) stays the unreviewed, view-only path for individuals. A one-reader Selected Members
--     selection is an official publication: reviewed, owned by the author's primary department and indexed for that
--     reader only. Reviewers may narrow a selection down to one reader; widening is still refused.
--   * Only the commit-time size check changes. Existing selections all have 2-100 readers, so no data changes.
-- Operator-class: apply as the trusted superuser. The replaced routine keeps its owner, SECURITY DEFINER mode and
-- grants; no owner change and no new definer routine.

CREATE OR REPLACE FUNCTION arden.check_reader_selection_size()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'arden', 'pg_temp'
AS $function$
DECLARE reader_count integer;
BEGIN
    SELECT count(*) INTO reader_count FROM policy_reader WHERE reader_policy_id = NEW.id;
    IF NEW.mode = 'SELECTED_MEMBERS' AND reader_count NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'Selected Members needs 1 to 100 readers' USING ERRCODE = '23514';
    END IF;
    IF NEW.mode <> 'SELECTED_MEMBERS' AND reader_count <> 0 THEN
        RAISE EXCEPTION 'Only Selected Members selections list readers' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$function$;
