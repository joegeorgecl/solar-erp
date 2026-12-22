-- Give the built-in roles of companies created before Phase 3 the new quote permissions,
-- matching what new companies get (src/common/permissions.ts DEFAULT_ROLES).
UPDATE roles SET permissions = array_append(permissions, 'quotes.create')
  WHERE name IN ('Manager', 'Sales Executive') AND NOT is_system AND NOT ('quotes.create' = ANY(permissions));
UPDATE roles SET permissions = array_append(permissions, 'quotes.approve')
  WHERE name = 'Manager' AND NOT is_system AND NOT ('quotes.approve' = ANY(permissions));
