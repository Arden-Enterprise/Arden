SET search_path TO arden_system, arden, public;

-- Decision 0041 slice F: one Root per installation, created by First-Time
-- Setup and reset only by the server recovery command. The isolated System
-- Admin identity (0071-0074) is Root; the MANAGE_SYSTEM_ADMINS lifecycle and
-- its `manager` RLS mode are retired. No table: one partial unique index,
-- three narrowed policies and one dropped, one widened check and one reviewed
-- routine.

DO $$
BEGIN
    IF (SELECT count(*) FROM arden_system.administrator WHERE status = 'ACTIVE') > 1 THEN
        RAISE EXCEPTION 'Decision 0041 allows one Root: revoke all but one active System Admin before this migration'
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE UNIQUE INDEX uq_administrator_single_root ON arden_system.administrator ((true)) WHERE status = 'ACTIVE';

-- Existing installations may already have an active Root that has not yet opened every active
-- organization; backfill its hidden ROOT memberships now so B3 notices reach it immediately.
DO $$
DECLARE
    root_id uuid;
BEGIN
    SELECT id INTO root_id FROM arden_system.administrator WHERE status = 'ACTIVE' LIMIT 1;
    IF root_id IS NOT NULL THEN
        PERFORM arden_system.provision_root_membership(root_id, NULL);
        PERFORM arden_system.provision_root_membership(root_id, o.id)
          FROM arden.organization o WHERE o.status = 'ACTIVE';
    END IF;
END;
$$;

-- The recovery command acts for the server operator, who has no administrator row.
ALTER TABLE arden_system.administration_event DROP CONSTRAINT ck_sys_admin_event_actor;
ALTER TABLE arden_system.administration_event ADD CONSTRAINT ck_sys_admin_event_actor
    CHECK (actor_id IS NOT NULL OR event_type IN ('SYSTEM_ADMIN_SIGN_IN_FAILED', 'ROOT_RECOVERED'));

ALTER POLICY sys_admin_access ON arden_system.administrator
    USING (current_setting('arden.system_auth_mode', true) IN ('setup', 'sign_in')
        OR (current_setting('arden.system_auth_mode', true) = 'session'
            AND id = NULLIF(current_setting('arden.actor_id', true), '')::uuid))
    WITH CHECK (current_setting('arden.system_auth_mode', true) = 'setup');

DROP POLICY sys_admin_event_read ON arden_system.administration_event;

ALTER POLICY sys_admin_event_insert ON arden_system.administration_event
    WITH CHECK (current_setting('arden.system_auth_mode', true) IN ('setup', 'sign_in', 'session')
        AND NOT (actor_id IS DISTINCT FROM NULLIF(current_setting('arden.actor_id', true), '')::uuid));

ALTER POLICY sys_admin_session_access ON arden_system.admin_session
    USING (current_setting('arden.system_auth_mode', true) IN ('setup', 'sign_in')
        OR (current_setting('arden.system_auth_mode', true) = 'session'
            AND id = NULLIF(current_setting('arden.system_session_id', true), '')::uuid))
    WITH CHECK ((current_setting('arden.system_auth_mode', true) IN ('setup', 'sign_in')
            AND admin_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid)
        OR (current_setting('arden.system_auth_mode', true) = 'session'
            AND id = NULLIF(current_setting('arden.system_session_id', true), '')::uuid));

-- The recovery command. Possession of the server's system-auth credentials is
-- the proof of owning the installation. Root keeps its identity (and with it
-- its memberships and audit history); its email, name and password are
-- replaced, every Root session ends and the reset is audited. Before First-Time
-- Setup there is no Root to recover, so the command refuses.
CREATE FUNCTION arden_system.recover_root(p_email text, p_full_name text, p_password_hash text, p_request_id text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = arden_system, arden, pg_temp AS $$
DECLARE
    root_id uuid;
    previous_email text;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('arden:system-administrator-lifecycle', 0));
    IF p_email IS NULL OR p_email <> lower(btrim(p_email)) OR p_email !~ '^[^@\s]+@[^@\s]+$'
        OR char_length(btrim(coalesce(p_full_name, ''))) NOT BETWEEN 1 AND 200
        OR p_password_hash IS NULL OR p_password_hash !~ '^scrypt\$'
        OR char_length(btrim(coalesce(p_request_id, ''))) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'Invalid recovery input' USING ERRCODE = '22023';
    END IF;
    SELECT a.id, a.email INTO root_id, previous_email FROM arden_system.administrator a
     ORDER BY (a.status = 'ACTIVE') DESC, a.created_at DESC, a.id LIMIT 1 FOR UPDATE;
    IF root_id IS NULL THEN
        RAISE EXCEPTION 'No Root exists yet: complete First-Time Setup instead' USING ERRCODE = 'P0002';
    END IF;
    UPDATE arden_system.administrator SET email = p_email, full_name = btrim(p_full_name),
        password_hash = p_password_hash, status = 'ACTIVE', revoked_by_id = NULL, revoked_at = NULL, updated_at = now()
     WHERE id = root_id;
    DELETE FROM arden_system.admin_session WHERE admin_id = root_id;
    PERFORM arden_system.provision_root_membership(root_id, NULL);
    PERFORM arden_system.provision_root_membership(root_id, o.id)
      FROM arden.organization o WHERE o.status = 'ACTIVE';
    INSERT INTO arden_system.administration_event (actor_id, event_type, target_id, request_id, details)
    VALUES (NULL, 'ROOT_RECOVERED', root_id, p_request_id,
        jsonb_build_object('emailChanged', previous_email IS DISTINCT FROM p_email));
    RETURN root_id;
END;
$$;
REVOKE ALL ON FUNCTION arden_system.recover_root(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION arden_system.recover_root(text, text, text, text) TO arden_system_auth;
