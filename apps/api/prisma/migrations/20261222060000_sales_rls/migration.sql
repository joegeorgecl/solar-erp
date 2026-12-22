-- Row-level security for the Sales CRM tables (same rule as the Phase 1 tables).
GRANT SELECT, INSERT, UPDATE, DELETE ON
  lead_stages, lead_sources, leads, lead_activities, assignment_rules, tasks, counters
TO crm_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_stages','lead_sources','leads','lead_activities','assignment_rules','tasks','counters']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;
