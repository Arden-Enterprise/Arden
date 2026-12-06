"""Exercise the release migration-owner handoff on the disposable CI database."""
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "deploy" / "release"))
from management import migration_role_name, migration_role_probe_sql, valid_migration_role_probe


REVIEWED_FULL_SCHEMA_MIGRATION_COUNT = 121
REVIEWED_BASELINE_DEFINER_COUNT = 66
# Isolated System Admin executors (0072/0074). They stay superuser-owned and outside the transfer.
REVIEWED_SYSTEM_DEFINERS = {
    "console_report(uuid, text, uuid, timestamp with time zone, timestamp with time zone, text, text, integer, integer)",
    "installation_setup_status()",
    "protect_last_administrator()",
    # Decision 0041 Root routines (0099), executable only by arden_system_auth.
    "provision_root_membership(uuid, uuid)",
    "list_root_organizations(uuid)",
    "list_iam_admins(uuid, uuid)",
    "set_iam_admin_permissions(uuid, uuid, uuid, text[], text)",
    "record_root_action(uuid, uuid, text, text, integer, text)",
    # Decision 0041 slice F (0105): the server recovery command resets Root.
    "recover_root(text, text, text, text)",
    # ADR 0044 organization deletion (0111).
    "require_active_root(uuid)",
    "preview_organization_deletion(uuid, uuid)",
    "organization_deletion_state(uuid, uuid)",
    "schedule_organization_deletion(uuid, uuid, text, text, text, text, text)",
    "cancel_organization_deletion(uuid, uuid, uuid, text)",
    # ADR 0044 lifecycle notice delivery summary (0113).
    "organization_deletion_notice_summary(uuid, uuid)",
    # ADR 0044 purge worker and Root receipt/retry (0119).
    "claim_organization_purge()",
    "prepare_organization_purge_files(uuid, uuid, uuid)",
    "advance_organization_purge(uuid, uuid, uuid, text)",
    "finalize_organization_purge(uuid, uuid, uuid)",
    "expire_organization_deletion_receipts()",
    "organization_deletion_receipts(uuid, uuid)",
    "organization_deletion_ledger_entry(uuid, uuid, uuid)",
    "organization_restore_matches_ledger(jsonb)",
    "retry_organization_purge(uuid, uuid, uuid, text)",
}
REVIEWED_GRAPH_DEFINERS = {
    "current_readable_document_ids()",
    "actor_can_manage_relationship_source(uuid, uuid)",
    "enforce_document_relationship_invariants()",
    "remove_governed_document_relationship(uuid, uuid)",
    "list_graph_monitor_documents(boolean)",
    "get_publication_renewal_state(uuid)",
}
REVIEWED_MAINTENANCE_DEFINERS = {
    "list_maintenance_correction_tasks(uuid)",
    "lock_maintenance_correction(uuid, uuid, boolean)",
    "read_maintenance_correction(uuid)",
    "maintenance_handoff_open(uuid, uuid, uuid)",
    "notify_maintenance_correction_transition()",
    "enqueue_maintenance_submission_notices()",
    "enqueue_maintenance_case_notice(uuid, uuid, uuid, text, text)",
    "list_closed_publication_reports()",
    "list_closed_publication_reports(uuid)",
    "list_maintenance_document_versions(uuid, uuid)",
    "list_maintenance_eligible_reviewers(uuid)",

    "maintenance_actor_can_review_version(uuid)",
    "maintenance_auto_link_similar_cases(uuid)",

    "maintenance_lock_document(uuid)",
    "maintenance_membership_can_review_version(uuid, uuid)",
    "maintenance_next_event_sequence(uuid)",
    "maintenance_publication_proof(uuid, uuid)",
    "maintenance_version_source(uuid)",
    "maintenance_versions_expired(uuid[])",
}


def verify_full_schema(container):
    """Leave the disposable real schema transferred before the API/RLS suite runs."""
    role = migration_role_name("staging")

    def sql(text):
        result = subprocess.run(
            ["docker", "exec", "-i", container, "psql", "--no-psqlrc", "-U", "postgres",
             "-d", "arden_test_ci", "-Atq", "-v", "ON_ERROR_STOP=1"],
            input=text, text=True, capture_output=True, timeout=90)
        if result.returncode:
            raise RuntimeError("Full-schema ownership rehearsal failed")
        return result.stdout.strip()

    if sql("SELECT count(*) FROM public.arden_schema_migrations") != str(REVIEWED_FULL_SCHEMA_MIGRATION_COUNT):
        raise ValueError("Review the full-schema ownership fixture when migrations change")
    sql(f"CREATE ROLE {role} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS "
        "NOCREATEDB NOCREATEROLE NOREPLICATION")
    template = Path("deploy/release/migration-owner-template.sql").read_text(encoding="utf-8")
    sql(template.replace("__EXPECTED_DATABASE__", "arden_test_ci").replace("__MIGRATION_ROLE__", role))
    sql(f"ALTER ROLE {role} LOGIN")
    if not valid_migration_role_probe(sql(f"SET ROLE {role};" + migration_role_probe_sql()),
                                      "arden_test_ci", role):
        raise AssertionError("Full-schema migration owner is not scoped correctly")
    preserved = set(sql("SELECT format('%s(%s)', p.proname, oidvectortypes(p.proargtypes)) "
                        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
                        "WHERE n.nspname='arden' AND p.prosecdef AND "
                        "p.proowner='postgres'::regrole").splitlines())
    reviewed = REVIEWED_MAINTENANCE_DEFINERS | REVIEWED_GRAPH_DEFINERS | {
        "actor_can_maintain_published_document(uuid)",
        "actor_can_access_unpublished_draft(uuid, uuid, uuid, uuid)",
        "actor_is_renewal_target_author(uuid, uuid)",
        "capture_review_submission_base()",
        "create_publication_change_request(uuid, text, text, uuid, uuid, text)",
        "discard_update_draft(uuid, integer, text)",
        "list_document_provenance(uuid[])",
        "list_maintenance_publication_requests(uuid)",
        "list_shared_company_files(uuid)",
        "notify_owner_department_handoff(uuid, text, text)",
        "publication_history_access_ids(uuid)",
        "review_submission_base_version(uuid)",
        "transfer_document_owner_department(uuid, uuid, text, text)",
        "update_organization_direct_share_settings(uuid, boolean, integer, text)",
        "organization_is_locked(uuid)",
        "organization_response_closed(uuid)",
        "private_workspace_is_locked(uuid)",
        "share_organization_lifecycle_lock(uuid)",
        "enqueue_organization_lifecycle_notices()",
        "claim_organization_lifecycle_notices(uuid, integer, integer)",
        "complete_organization_lifecycle_notice(uuid, uuid)",
        "fail_organization_lifecycle_notice(uuid, uuid, text)",
        "remove_organization_member(uuid, text, text)",
    }
    if (len(preserved) != REVIEWED_BASELINE_DEFINER_COUNT + len(REVIEWED_MAINTENANCE_DEFINERS)
            or not reviewed.issubset(preserved)
            or "notify_arden_publication_share()" not in preserved):
        raise AssertionError("Reviewed SECURITY DEFINER execution identities were not preserved")
    system_definers = set(sql("SELECT format('%s(%s)', p.proname, oidvectortypes(p.proargtypes)) "
                              "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
                              "WHERE n.nspname='arden_system' AND p.prosecdef "
                              "AND p.proowner='postgres'::regrole").splitlines())
    foreign_system_owners = sql("SELECT count(*) FROM (SELECT n.nspowner AS owner FROM pg_namespace n "
                                "WHERE n.nspname='arden_system' UNION ALL SELECT c.relowner FROM pg_class c "
                                "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='arden_system' "
                                "UNION ALL SELECT p.proowner FROM pg_proc p JOIN pg_namespace n "
                                "ON n.oid=p.pronamespace WHERE n.nspname='arden_system') o "
                                "WHERE o.owner <> 'postgres'::regrole")
    if system_definers != REVIEWED_SYSTEM_DEFINERS or foreign_system_owners != "0":
        raise AssertionError("Isolated System Admin objects must stay with the bootstrap superuser")
    repair = Path("deploy/release/security-definer-owner-repair.sql").read_text(encoding="utf-8")
    repair = repair.replace("__EXPECTED_DATABASE__", "arden_test_ci").replace("__MIGRATION_ROLE__", role)
    sql(f"ALTER FUNCTION arden.notify_arden_publication_share() OWNER TO {role}")
    sql("CREATE FUNCTION arden.unreviewed_recovery_probe() RETURNS void "
        "LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN; END; $$")
    try:
        sql(repair)
    except RuntimeError:
        pass
    else:
        raise AssertionError("Recovery accepted an unreviewed SECURITY DEFINER routine")
    if sql("SELECT proowner::regrole FROM pg_proc "
           "WHERE oid='arden.notify_arden_publication_share()'::regprocedure") != role:
        raise AssertionError("Rejected recovery changed an executor owner")
    sql("DROP FUNCTION arden.unreviewed_recovery_probe()")
    sql(repair)
    if sql("SELECT proowner::regrole FROM pg_proc "
           "WHERE oid='arden.notify_arden_publication_share()'::regprocedure") != "postgres":
        raise AssertionError("Reviewed share executor was not recovered")
    print("PASS: full schema transferred; API suite will run with the real post-transfer ownership")


def main():
    container = os.environ.get("ARDEN_TEST_POSTGRES_CONTAINER", "")
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or os.environ.get("GITHUB_REPOSITORY") != "Arden-Enterprise/Arden"
            or not re.fullmatch(r"[a-f0-9]{64}", container)):
        raise ValueError("Requires this repository's disposable GitHub PostgreSQL service")

    def docker(*args, data=None, check=True):
        return subprocess.run(["docker", *args], input=data, check=check,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)

    values = docker("inspect", "--format", "{{json .Config.Env}}", container).stdout.decode()
    if '"POSTGRES_DB=arden_test_ci"' not in values:
        raise ValueError("Refusing a container without the disposable test marker")

    if sys.argv[1:] == ["--full-schema"]:
        verify_full_schema(container)
        return
    if sys.argv[1:]:
        raise ValueError("Unknown ownership verification mode")

    database = "arden_test_owner_" + uuid.uuid4().hex
    role = migration_role_name("staging")
    existing = docker("exec", container, "psql", "--no-psqlrc", "-U", "postgres", "-d", "postgres",
                      "-Atq", "-c", "SELECT 1 FROM pg_roles WHERE rolname = '" + role + "'").stdout.strip()
    if existing:
        raise ValueError("The disposable CI cluster already contains the dedicated test role")

    def sql(query, expected=True):
        result = docker("exec", "-i", container, "psql", "--no-psqlrc", "-U", "postgres", "-d", database,
                        "-Atq", "-v", "ON_ERROR_STOP=1", data=query.encode(), check=False)
        if expected and result.returncode != 0:
            raise RuntimeError("Disposable PostgreSQL ownership setup failed")
        if not expected and result.returncode == 0:
            raise AssertionError("The migration role unexpectedly changed an out-of-scope object")
        return result.stdout.decode().strip()

    docker("exec", container, "psql", "--no-psqlrc", "-U", "postgres", "-d", "postgres", "-v",
           "ON_ERROR_STOP=1", "-c", f"CREATE ROLE {role} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS "
                                      "NOCREATEDB NOCREATEROLE NOREPLICATION")
    docker("exec", container, "createdb", "-U", "postgres", "--template=template0", database)
    try:
        sql("CREATE SCHEMA arden;"
            "CREATE TABLE arden.owner_probe(id integer PRIMARY KEY, payload text);"
            "CREATE SEQUENCE arden.owner_probe_sequence;"
            "CREATE TYPE arden.owner_probe_enum AS ENUM ('active','retired');"
            "CREATE DOMAIN arden.owner_probe_domain AS text;"
            "CREATE TYPE arden.owner_probe_composite AS (label text);"
            "CREATE FUNCTION arden.owner_probe_function(integer) RETURNS integer "
            "LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;"
            "CREATE TABLE public.arden_schema_migrations(migration_id text PRIMARY KEY, "
            "applied_at timestamptz NOT NULL DEFAULT now());"
            "CREATE TABLE public.outside_probe(id integer PRIMARY KEY);"
            "CREATE SCHEMA auth; CREATE TABLE auth.users(id integer PRIMARY KEY);")

        template = Path("deploy/release/migration-owner-template.sql").read_text(encoding="utf-8")
        template = template.replace("__EXPECTED_DATABASE__", database).replace("__MIGRATION_ROLE__", role)
        if "__EXPECTED_DATABASE__" in template or "__MIGRATION_ROLE__" in template:
            raise ValueError("Migration ownership template contains an unresolved placeholder")
        sql(template)
        docker("exec", container, "psql", "--no-psqlrc", "-U", "postgres", "-d", "postgres", "-v",
               "ON_ERROR_STOP=1", "-c", f"ALTER ROLE {role} LOGIN")

        probe = sql("SET ROLE " + role + ";\n" + migration_role_probe_sql())
        if not valid_migration_role_probe(probe, database, role):
            raise AssertionError("Migration role probe did not match the approved scope: " + probe)

        sql("SET ROLE " + role + ";"
            "CREATE TABLE arden.created_by_migration(id integer PRIMARY KEY);"
            "INSERT INTO public.arden_schema_migrations(migration_id) VALUES ('0001_probe');")
        sql("SET ROLE " + role + "; CREATE TABLE public.forbidden_probe(id integer);", expected=False)
        sql("SET ROLE " + role + "; ALTER TABLE auth.users ADD COLUMN forbidden_probe integer;", expected=False)
        sql("SET ROLE " + role + "; ALTER TABLE public.outside_probe ADD COLUMN forbidden_probe integer;",
            expected=False)
        print("PASS: temporary ownership grants were revoked; migration role can change Arden and its ledger only")
    finally:
        docker("exec", container, "dropdb", "-U", "postgres", "--if-exists", database)
        docker("exec", container, "psql", "--no-psqlrc", "-U", "postgres", "-d", "postgres", "-v",
               "ON_ERROR_STOP=1", "-c", f"DROP ROLE IF EXISTS {role}")


if __name__ == "__main__":
    main()
