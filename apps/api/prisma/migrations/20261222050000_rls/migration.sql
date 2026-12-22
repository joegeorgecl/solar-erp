-- Row-level security: the database itself keeps each company's data separate.
-- The app runs company requests as role crm_app and sets app.company_id per transaction.
-- crm_app is not the table owner and not a superuser, so these policies always apply to it.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_app') THEN
    -- Development password. In production: ALTER ROLE crm_app PASSWORD '<strong secret>';
    CREATE ROLE crm_app LOGIN PASSWORD 'crm_app_dev';
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO crm_app;

-- Platform tables: read-only, and platform_admins not at all.
GRANT SELECT ON plans, companies TO crm_app;
REVOKE ALL ON platform_admins FROM crm_app;

-- Company tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, roles, user_roles, teams, team_members, regions, user_regions, audit_logs
TO crm_app;

CREATE OR REPLACE FUNCTION current_company_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.company_id', true), '')::uuid
$$;

-- companies: a company sees only itself.
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_self ON companies TO crm_app USING (id = current_company_id());
-- The owner (migrations, platform admin) bypasses; that's what we want there.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','roles','user_roles','teams','team_members','regions','user_regions','audit_logs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;
