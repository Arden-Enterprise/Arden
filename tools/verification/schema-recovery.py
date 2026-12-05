"""Rehearse the publication reset, 0022-0118 forward upgrade and scoped restore on a disposable CI DB.

This is verification, not a release/migration command. It accepts only the
GitHub job's PostgreSQL service and creates its own unpredictable test database.
No backup is published or retained outside the temporary runner.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import uuid


REVIEWED_FORWARD_MIGRATION = 118


def validate_migration_inventory(migrations):
    """Keep this destructive disposable rehearsal bounded to reviewed history."""
    if [p.name[:4] for p in migrations] != [f"{n:04}" for n in range(1, REVIEWED_FORWARD_MIGRATION + 1)]:
        raise ValueError("Revisit this bounded rehearsal before changing migration inventory")


def main():
    container = os.environ.get("ARDEN_TEST_POSTGRES_CONTAINER", "")
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or os.environ.get("GITHUB_REPOSITORY") != "Arden-Enterprise/Arden"
            or not re.fullmatch(r"[a-f0-9]{64}", container)):
        raise ValueError("Requires this repository's disposable GitHub PostgreSQL service")

    def docker(*args, data=None):
        return subprocess.run(["docker", *args], input=data, check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90).stdout

    values = json.loads(docker("inspect", "--format", "{{json .Config.Env}}", container))
    if "POSTGRES_DB=arden_test_ci" not in values:
        raise ValueError("Refusing a container without the disposable test marker")
    database = "arden_test_recovery_" + uuid.uuid4().hex

    def sql(query):
        return docker("exec", "-i", container, "psql", "--no-psqlrc", "-U", "postgres",
                      "-d", database, "-Atq", "-v", "ON_ERROR_STOP=1", data=query.encode())

    def snapshot():
        # Every selected table, including the migration ledger, compared by value.
        tables = sql("SELECT quote_ident(schemaname)||'.'||quote_ident(tablename) FROM pg_tables "
                     "WHERE schemaname='arden' OR (schemaname='public' AND "
                     "tablename='arden_schema_migrations') ORDER BY 1;").decode().splitlines()
        result = {}
        for table in tables:
            rows = sql(f"SELECT row_to_json(t)::text FROM {table} t ORDER BY row_to_json(t)::text;")
            result[table] = hashlib.sha256(rows).hexdigest()
        return result

    migrations = sorted(Path("apps/api/migrations").glob("[0-9][0-9][0-9][0-9]_*.sql"))
    validate_migration_inventory(migrations)
    spec = importlib.util.spec_from_file_location('publication_upgrade', 'deploy/release/publication_upgrade.py')
    upgrade = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(upgrade)
    # The historical reset bundle remains bounded to 0018–0021. New forward
    # migrations are rehearsed separately, never smuggled into that operator tool.
    grouped = upgrade.render_upgrade([{'name': p.name, 'sql': p.read_text(encoding='utf-8')}
                                      for p in migrations[:21]])

    def migration_sql(paths):
        return "\n".join(p.read_text(encoding="utf-8") + "\nINSERT INTO public.arden_schema_migrations "
                         f"(migration_id) VALUES ('{p.stem}');" for p in paths)

    docker("exec", container, "createdb", "-U", "postgres", "--template=template0", database)
    try:
        sql("BEGIN; CREATE TABLE public.arden_schema_migrations (migration_id text PRIMARY KEY, "
            "applied_at timestamptz NOT NULL DEFAULT now());\n" + migration_sql(migrations[:17]) + "\nCOMMIT;")
        sql("INSERT INTO arden.organization(organization_id,name,slug) VALUES "
            "('10000000-0000-4000-8000-000000000001','Synthetic recovery fixture','restore-fixture');"
            "INSERT INTO arden.knowledge_base(organization_id,name,scope_type) VALUES "
            "('10000000-0000-4000-8000-000000000001','Disposable content','ORGANIZATION');"
            "CREATE TABLE public.outside_restore_boundary(value text);"
            "INSERT INTO public.outside_restore_boundary VALUES ('preserve-external-service');")
        before = snapshot()
        # pg_dump --table overrides --schema; use two independently complete
        # archives, then restore both inside the same transaction.
        backup = docker("exec", container, "pg_dump", "-U", "postgres", "-d", database,
                        "--format=custom", "--schema=arden")
        ledger = docker("exec", container, "pg_dump", "-U", "postgres", "-d", database,
                        "--format=custom", "--table=public.arden_schema_migrations")
        listing = docker("exec", "-i", container, "pg_restore", "--list", data=backup)
        assert b"SCHEMA - arden" in listing and b"knowledge_base" in listing
        assert b"arden_schema_migrations" in docker("exec", "-i", container, "pg_restore", "--list", data=ledger)
        # Failure before commit must preserve the complete old schema and data.
        try:
            sql(grouped.removesuffix('COMMIT;\n') + "SELECT 1/0; COMMIT;\n")
            raise AssertionError("Expected failed migration rehearsal")
        except subprocess.CalledProcessError:
            assert snapshot() == before, "Failed transaction changed baseline"
        sql(grouped)
        assert sql("SELECT count(*) FROM arden.knowledge_base;").strip() == b"0"
        assert sql("SELECT count(*) FROM public.arden_schema_migrations;").strip() == b"21"
        assert sql("SELECT count(*) FROM arden.organization;").strip() == b"1"
        upgraded = snapshot()
        try:
            sql(grouped)
            raise AssertionError("Grouped upgrade accepted an already upgraded database")
        except subprocess.CalledProcessError:
            assert snapshot() == upgraded, "Baseline rejection changed upgraded data"
        sql("INSERT INTO arden.knowledge_base(organization_id,name,scope_type) VALUES "
            "('10000000-0000-4000-8000-000000000001','Preserve on reviewer upgrade','ORGANIZATION');")
        before_reviewer_upgrade = snapshot()
        forward = ("BEGIN; SELECT pg_advisory_xact_lock(hashtext('arden:migrations'));\n"
                   + migration_sql(migrations[21:109]) + "\n")
        try:
            sql(forward + "SELECT 1/0; COMMIT;")
            raise AssertionError("Expected failed reviewer migration rehearsal")
        except subprocess.CalledProcessError:
            assert snapshot() == before_reviewer_upgrade, "Failed reviewer upgrade changed baseline"
        sql(forward + "COMMIT;")
        assert sql("SELECT count(*) FROM public.arden_schema_migrations;").strip() == b"109"
        assert sql("SELECT count(*) FROM pg_tables WHERE schemaname IN ('arden','arden_system');").strip() == b"55"
        assert sql("SELECT count(*) FROM information_schema.columns WHERE table_schema IN "
                   "('arden','arden_system') AND (table_schema,table_name) IN "
                   "(SELECT schemaname,tablename FROM pg_tables);").strip() == b"542"
        assert sql("SELECT to_regclass('arden.audience') IS NULL AND "
                   "to_regclass('arden.shared_submission') IS NULL;").strip() == b"t"
        assert sql("SELECT to_regclass('arden.uq_company_document_share_active') IS NULL AND "
                   "to_regclass('arden.uq_uploaded_pdf_share_active') IS NOT NULL;").strip() == b"t"
        assert sql("SELECT NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='arden' "
                   "AND table_name='uploaded_pdf' AND column_name='legacy_working_version_id');").strip() == b"t"
        assert sql("SELECT name FROM arden.knowledge_base;").strip() == b"Preserve on reviewer upgrade"
        assert sql("SELECT count(*) FROM arden.organization;").strip() == b"1"
        assert sql("SELECT column_default FROM information_schema.columns "
                   "WHERE table_schema='arden' AND table_name='review_submission' "
                   "AND column_name='review_rule';").strip() == b"'GRANT_SCOPE'::text"
        sql("""
            INSERT INTO arden.account (id, email, full_name)
                VALUES ('10000000-0000-4000-8000-000000000011', 'pdf-owner@example.test', 'Original Owner');
            INSERT INTO arden.membership (id, organization_id, account_id)
                VALUES ('10000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-000000000001',
                        '10000000-0000-4000-8000-000000000011');
            INSERT INTO arden.uploaded_pdf (id, organization_id, owner_id, name, file_uri, content_hash, size_bytes)
                VALUES ('10000000-0000-4000-8000-000000000013', '10000000-0000-4000-8000-000000000001',
                        '10000000-0000-4000-8000-000000000012', 'Existing PDF',
                        'arden-private-object://rehearsal.pdf', repeat('a', 64), 123);
        """)
        sql("BEGIN; " + migration_sql(migrations[109:]) + "\nCOMMIT;")
        assert sql("SELECT count(*) FROM public.arden_schema_migrations;").strip() == str(REVIEWED_FORWARD_MIGRATION).encode()
        assert sql(
            "SELECT convalidated FROM pg_constraint WHERE conrelid='arden.case_event'::regclass "
            "AND conname='ck_case_event_details';"
        ).strip() == b"t"
        assert sql(
            "SELECT count(*) FROM pg_policy WHERE polrelid='arden.case_event'::regclass "
            "AND NOT polpermissive AND polname IN ('maintenance_discussion_read','maintenance_discussion_write');"
        ).strip() == b"2"
        assert sql(
            "SELECT convalidated AND pg_get_constraintdef(oid) LIKE '%CLARIFICATION_REQUIRED%' "
            "FROM pg_constraint WHERE conrelid = 'arden.conversation_turn'::regclass "
            "AND conname = 'conversation_turn_status_check';"
        ).strip() == b"t"
        assert sql("SELECT count(*) FROM pg_tables WHERE schemaname IN ('arden','arden_system');").strip() == b"54"
        assert sql("SELECT count(*) FROM information_schema.columns WHERE table_schema='arden' "
                   "AND table_name='case_link' AND column_name IN "
                   "('link_origin','state','similarity_score','confirmed_by_id','confirmed_at',"
                   "'dismissed_by_id','dismissed_at');").strip() == b"7"
        assert sql("SELECT count(*) FROM information_schema.columns WHERE table_schema='arden' "
                   "AND table_name='company_document' AND column_name IN "
                   "('active_editor_id','active_editor_updated_at');").strip() == b"2"
        assert sql("SELECT to_regclass('arden.uploaded_pdf') IS NULL AND EXISTS ("
                   "SELECT 1 FROM arden.private_document d JOIN arden.private_version v ON v.document_id=d.id "
                   "WHERE d.id='10000000-0000-4000-8000-000000000013' AND d.title='Existing PDF' "
                   "AND v.size_bytes=123 AND v.file_uri='arden-private-object://rehearsal.pdf');").strip() == b"t"
        # Recover only Arden and its ledger, keeping the external service probe.
        restore = docker("exec", "-i", container, "pg_restore", "--file=-", data=backup)
        restore += docker("exec", "-i", container, "pg_restore", "--file=-", data=ledger)
        sql("BEGIN; DROP SCHEMA IF EXISTS arden_system CASCADE; DROP SCHEMA arden CASCADE; DROP TABLE public.arden_schema_migrations;\n"
            + restore.decode("utf-8") + "\nCOMMIT;")
        assert snapshot() == before, "Restored data/ledger differs from baseline"
        assert sql("SELECT value FROM public.outside_restore_boundary;").strip() == b"preserve-external-service"
        assert sql("SELECT to_regclass('arden.knowledge_index_generation') IS NULL;").strip() == b"t"
        assert sql("SELECT count(*) FROM pg_trigger WHERE tgname='trg_audit_event_append_only';").strip() == b"1"
        print(f"PASS: atomic reset/forward failures, populated 0021->{REVIEWED_FORWARD_MIGRATION:04} upgrade, "
              "exact table/ledger restore, external boundary preserved")
    finally:
        docker("exec", container, "dropdb", "-U", "postgres", database)


if __name__ == "__main__":
    main()
