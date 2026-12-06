-- Operator-only recovery of the pre-transfer internal execution identity.
-- Substitute the validated database and the fixed environment migration role.
-- No table data, runtime role, RLS policy, function body or EXECUTE grant changes.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(hashtext('arden:migrations'));
DO $repair_internal_execution$
DECLARE
    item record;
    -- Exact `arden` inventory after migrations 0001-0120 (80 routines).
    -- `arden_system` routines are never transferred to the migration role (see the owner template).
    expected_names text[] := ARRAY[
        -- Reviewed baseline (0001-0022).
        'claim_knowledge_index_job',
        'complete_knowledge_index_job', 'complete_knowledge_index_job_unordered_v1',
        'fail_knowledge_index_job', 'organization_has_active_reviewer_grant',
        'validate_review_decision',
        'validate_shared_draft_source', 'validate_shared_submission',
        -- 0024-0026 Target Readers, approved readers and review authors.
        'check_reader_selection_size', 'reader_selection_member_facts', 'validate_reader_selection',
        'validate_selected_reader', 'validate_submission_reader_selection',
        'submission_proposed_reader_directory', 'review_submission_authors',
        -- 0027 categories; 0030 reader directory; 0032 governed AI sources.
        'eligible_ai_publications',
        'knowledge_reader_directory',
        -- 0035 publication changes; 0036 preparation retry.
        'apply_publication_change', 'retry_knowledge_publication',
        -- 0037 governance (decision 0023).
        'list_governance_publications', 'open_governance_inspection', 'use_governance_inspection',
        'responsible_publication_view', 'withdraw_publication_directly',
        -- 0039 notification fan-out; 0040 trigger-only placement validator;
        -- 0061 approved reader-change share fan-out; 0063 least-privilege System Console.
        'notify_arden_notification', 'notify_arden_publication_share',
        'validate_collection_placement',
        -- 0068 renewal requests, renewal state and expiry reminders (decision 0032).
        'request_publication_renewal', 'list_publication_renewal_state',
        'enqueue_publication_expiry_reminders', 'list_publication_author_names',
        -- 0068 author decision on renewals asked on their behalf (decisions 0032/0033).
        'decide_on_behalf_renewal',
        -- 0068 change-request target check for reviewers who are not readers.
        'publication_change_target_state',
        -- 0070 direct-share notice (decision 0034).
        'notify_private_item_share',
        -- 0071 least-privilege System Console (0074 removed `system_console_report`).
        'record_index_ai_usage',
        -- 0076 governed document relationships (decision 0036).
        'current_readable_document_ids', 'actor_can_manage_relationship_source',
        'enforce_document_relationship_invariants', 'remove_governed_document_relationship',
        -- 0077 Governance Monitor projection & exact renewal lookup (decision 0036).
        'list_graph_monitor_documents', 'get_publication_renewal_state',
        -- 0079 authorized Direct Share settings writer.
        'update_organization_direct_share_settings',
        -- 0094 version history and submission-scoped review base access.
        'publication_history_access_ids', 'review_submission_base_version', 'capture_review_submission_base',
        -- 0102 recipient-only resolution of a shared Release Document PDF.
        'list_shared_company_files',
        -- 0104 administrator access notices (decision 0041 B3/B4).
        'notify_admin_access', 'record_root_document_view',
        -- 0111 organization deletion access gate and lifecycle lock (ADR 0044).
        'organization_is_locked', 'private_workspace_is_locked', 'share_organization_lifecycle_lock',
        -- 0113 organization lifecycle notices (ADR 0044).
        'enqueue_organization_lifecycle_notices', 'claim_organization_lifecycle_notices',
        'complete_organization_lifecycle_notice', 'fail_organization_lifecycle_notice',
        -- 0114 department-maintained published documents and provenance (ADR 0044/0045).
        'actor_can_maintain_published_document', 'actor_can_access_unpublished_draft',
        'actor_is_renewal_target_author', 'discard_update_draft',
        'transfer_document_owner_department', 'create_publication_change_request',
        'list_document_provenance', 'list_maintenance_publication_requests',
        'notify_owner_department_handoff',
        -- 0119 late tenant-content emission gate (ADR 0044).
        'organization_response_closed',
        -- 0120 organization member removal (decision 0050).
        'remove_organization_member'];
    -- Flow 4 includes overloaded routines: match their exact signatures.
    expected_maintenance_signatures text[] := ARRAY[
        'enqueue_maintenance_submission_notices()',
        'enqueue_maintenance_case_notice(uuid, uuid, uuid, text, text)',
        'list_closed_publication_reports()',
        'list_closed_publication_reports(uuid)',
        'list_maintenance_document_versions(uuid, uuid)',
        'list_maintenance_eligible_reviewers(uuid)',
        'maintenance_actor_can_review_version(uuid)',
        'maintenance_auto_link_similar_cases(uuid)',
        'maintenance_lock_document(uuid)',
        'maintenance_membership_can_review_version(uuid, uuid)',
        'maintenance_next_event_sequence(uuid)',
        'maintenance_publication_proof(uuid, uuid)',
        'list_maintenance_correction_tasks(uuid)',
        'lock_maintenance_correction(uuid, uuid, boolean)',
        'read_maintenance_correction(uuid)',
        'maintenance_handoff_open(uuid, uuid, uuid)',
        'notify_maintenance_correction_transition()',
        'maintenance_version_source(uuid)',
        'maintenance_versions_expired(uuid[])'];
BEGIN
    IF current_database() <> '__EXPECTED_DATABASE__'
       OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper)
       OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres' AND rolsuper)
       OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '__MIGRATION_ROLE__'
                      AND NOT rolsuper AND NOT rolbypassrls) THEN
        RAISE EXCEPTION 'Refusing an unverified internal-executor recovery target';
    END IF;
    IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'arden' AND p.prosecdef) <> cardinality(expected_names) + cardinality(expected_maintenance_signatures)
       OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                   WHERE n.nspname = 'arden' AND p.prosecdef
                     AND ((p.proname <> ALL(expected_names)
                           AND format('%s(%s)', p.proname, oidvectortypes(p.proargtypes))
                               <> ALL(expected_maintenance_signatures))
                          OR p.proowner NOT IN ('postgres'::regrole, '__MIGRATION_ROLE__'::regrole)))
       OR EXISTS (SELECT 1 FROM unnest(expected_names) name
                   WHERE (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                           WHERE n.nspname = 'arden' AND p.prosecdef AND p.proname = name) <> 1)
       OR EXISTS (SELECT 1 FROM unnest(expected_maintenance_signatures) signature
                   WHERE (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                           WHERE n.nspname = 'arden' AND p.prosecdef
                             AND format('%s(%s)', p.proname, oidvectortypes(p.proargtypes)) = signature) <> 1) THEN
        RAISE EXCEPTION 'Internal function inventory/owners changed; review before recovery';
    END IF;
    FOR item IN
        SELECT p.oid::regprocedure AS signature
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'arden' AND p.prosecdef AND (p.proname = ANY(expected_names)
                OR format('%s(%s)', p.proname, oidvectortypes(p.proargtypes)) = ANY(expected_maintenance_signatures))
           AND p.proowner = '__MIGRATION_ROLE__'::regrole
    LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', item.signature);
    END LOOP;
END
$repair_internal_execution$;
COMMIT;
