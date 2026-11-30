SET search_path TO arden, public;

-- Decision 0041 slice C1: an IAM admin is a member holding the ORG_ADMIN role
-- plus one system role per permission that Root toggles. Each permission is a
-- system role with exactly one permission, so a toggle is one role_assignment
-- row and no new table is needed. ORG_ADMIN stays the "is an IAM admin" marker.
INSERT INTO permission (code, resource_type, action, description) VALUES
    ('ORG_MANAGE_REVIEWER_GRANTS', 'ORGANIZATION', 'MANAGE_REVIEWER_GRANTS', 'Grant and revoke other members'' reviewer grants'),
    ('ORG_GOVERN_DOCUMENTS', 'ORGANIZATION', 'GOVERN_DOCUMENTS', 'Governance catalog, audited inspection and direct withdrawal'),
    ('ORG_CONFIGURE_SHARING', 'ORGANIZATION', 'CONFIGURE_SHARING', 'Direct-share settings of the organization')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role (organization_id, code, name, description, is_system) VALUES
    (NULL, 'IAM_MEMBERS', 'IAM: Members', 'Invite and deactivate members and assign departments', true),
    (NULL, 'IAM_DEPARTMENTS', 'IAM: Departments', 'Create, edit and delete departments', true),
    (NULL, 'IAM_REVIEWER_GRANTS', 'IAM: Reviewer grants', 'Grant and revoke other members'' reviewer grants', true),
    (NULL, 'IAM_DOCUMENT_GOVERNANCE', 'IAM: Document governance', 'Governance catalog, inspection and direct withdrawal', true),
    (NULL, 'IAM_SHARING', 'IAM: Sharing configuration', 'Direct-share settings', true)
ON CONFLICT (code) WHERE organization_id IS NULL DO NOTHING;

INSERT INTO role_permission (role_id, permission_id)
SELECT r.id, p.id
  FROM (VALUES ('IAM_MEMBERS', 'ORG_MANAGE_MEMBERS'), ('IAM_DEPARTMENTS', 'ORG_MANAGE_DEPARTMENTS'),
               ('IAM_REVIEWER_GRANTS', 'ORG_MANAGE_REVIEWER_GRANTS'), ('IAM_DOCUMENT_GOVERNANCE', 'ORG_GOVERN_DOCUMENTS'),
               ('IAM_SHARING', 'ORG_CONFIGURE_SHARING')) AS m(role_code, permission_code)
  JOIN role r ON r.code = m.role_code AND r.organization_id IS NULL AND r.is_system
  JOIN permission p ON p.code = m.permission_code
ON CONFLICT DO NOTHING;

-- Every current Organization Admin becomes an IAM admin with all five
-- permissions, on the same organization scope and validity as ORG_ADMIN.
INSERT INTO role_assignment (membership_id, role_id, access_scope_id, status, valid_from, valid_until)
SELECT ra.membership_id, iam.id, ra.access_scope_id, 'ACTIVE', ra.valid_from, ra.valid_until
  FROM role_assignment ra
  JOIN role admin ON admin.id = ra.role_id AND admin.code = 'ORG_ADMIN' AND admin.is_system AND admin.organization_id IS NULL
  JOIN role iam ON iam.is_system AND iam.organization_id IS NULL
   AND iam.code IN ('IAM_MEMBERS', 'IAM_DEPARTMENTS', 'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')
 WHERE ra.status = 'ACTIVE'
   AND NOT EXISTS (SELECT 1 FROM role_assignment existing
                    WHERE existing.membership_id = ra.membership_id AND existing.role_id = iam.id
                      AND existing.access_scope_id = ra.access_scope_id AND existing.status = 'ACTIVE');

-- The organization creator may receive the IAM roles with ORG_ADMIN, exactly
-- as before for ORG_ADMIN alone. Other system roles remain excluded.
ALTER POLICY role_assignment_admin_insert ON role_assignment
    WITH CHECK (
        EXISTS (SELECT 1 FROM membership om
                 WHERE om.id = role_assignment.membership_id
                   AND om.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM access_scope s
                     WHERE s.id = role_assignment.access_scope_id
                       AND s.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM role r
                     WHERE r.id = role_assignment.role_id
                       AND (r.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                            OR (r.is_system AND r.code IN ('ORG_ADMIN', 'IAM_MEMBERS', 'IAM_DEPARTMENTS',
                                    'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')
                                AND EXISTS (SELECT 1 FROM organization o
                                             WHERE o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                                               AND o.created_by_account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid))))
        AND current_setting('arden.org_admin', true) = 'true');

ALTER POLICY role_assignment_admin_update ON role_assignment
    WITH CHECK (
        EXISTS (SELECT 1 FROM membership om
                 WHERE om.id = role_assignment.membership_id
                   AND om.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM access_scope s
                     WHERE s.id = role_assignment.access_scope_id
                       AND s.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM role r
                     WHERE r.id = role_assignment.role_id
                       AND (r.organization_id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                            OR (r.is_system AND r.code IN ('ORG_ADMIN', 'IAM_MEMBERS', 'IAM_DEPARTMENTS',
                                    'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')
                                AND EXISTS (SELECT 1 FROM organization o
                                             WHERE o.id = NULLIF(current_setting('arden.organization_id', true), '')::uuid
                                               AND o.created_by_account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid))))
        AND current_setting('arden.org_admin', true) = 'true');
