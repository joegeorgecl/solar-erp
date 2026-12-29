-- Existing companies get the documentation roles (see DOCS_ROLES in src/common/permissions.ts).
INSERT INTO roles (id, company_id, name, description, permissions)
SELECT gen_random_uuid(), c.id, 'Documentation Manager', 'Runs KSEB, MNRE, bank and subsidy paperwork',
  ARRAY['users.view','docs.view_all','docs.manage','docs.settings','tasks.assign']
FROM companies c
ON CONFLICT (company_id, name) DO NOTHING;

INSERT INTO roles (id, company_id, name, description, permissions)
SELECT gen_random_uuid(), c.id, 'Documentation Officer', 'Collects documents and files applications', ARRAY['docs.view_all']
FROM companies c
ON CONFLICT (company_id, name) DO NOTHING;

-- Whoever dispatches material may now plan the delivery routes; whoever manages projects keeps the staff directory.
UPDATE roles SET permissions = permissions || ARRAY['delivery.manage']
WHERE 'dispatch.manage' = ANY(permissions) AND NOT ('delivery.manage' = ANY(permissions)) AND NOT is_system;
UPDATE roles SET permissions = permissions || ARRAY['staff.manage']
WHERE 'projects.manage' = ANY(permissions) AND NOT ('staff.manage' = ANY(permissions)) AND NOT is_system;
