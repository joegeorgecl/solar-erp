-- Forms filled in on site survey visits and service tickets.
CREATE TABLE "form_templates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "applies_to" TEXT NOT NULL,
    "type_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "required" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "fields" JSONB NOT NULL DEFAULT '[]',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "form_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "form_responses" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "visit_id" UUID,
    "ticket_id" UUID,
    "lead_id" UUID,
    "filled_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "form_responses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "form_templates_company_id_applies_to_idx" ON "form_templates"("company_id", "applies_to");
CREATE INDEX "form_responses_company_id_lead_id_idx" ON "form_responses"("company_id", "lead_id");
CREATE UNIQUE INDEX "form_responses_visit_id_template_id_key" ON "form_responses"("visit_id", "template_id");
CREATE UNIQUE INDEX "form_responses_ticket_id_template_id_key" ON "form_responses"("ticket_id", "template_id");

ALTER TABLE "form_templates" ADD CONSTRAINT "form_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "form_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "service_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_filled_by_id_fkey" FOREIGN KEY ("filled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Each company sees only its own rows.
GRANT SELECT, INSERT, UPDATE, DELETE ON "form_templates", "form_responses" TO crm_app;
ALTER TABLE "form_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_responses" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "form_templates" TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
CREATE POLICY tenant_isolation ON "form_responses" TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());

-- Starter forms for the companies already here (new companies get them when they are created).
INSERT INTO "form_templates" ("id", "company_id", "name", "applies_to", "fields", "sort_order", "updated_at")
SELECT gen_random_uuid(), c.id, v.name, v.applies_to, v.fields, v.sort_order, CURRENT_TIMESTAMP
FROM companies c CROSS JOIN (VALUES
  ('Site survey', 'SURVEY', '[{"key":"roof","label":"Roof","type":"HEADING"},{"key":"roof_type","label":"Roof type","type":"CHOICE","options":["RCC flat","RCC sloped","Metal sheet","Tiled","Others"],"required":true},{"key":"shade_free_roof_area","label":"Shade-free roof area","type":"NUMBER","unit":"sq ft","required":true},{"key":"building_height","label":"Building height","type":"NUMBER","unit":"floors"},{"key":"any_shade_on_the_roof","label":"Any shade on the roof?","type":"YES_NO"},{"key":"shade_details","label":"Shade details","type":"LONG_TEXT","hint":"Trees, water tank, nearby buildings, and when the shade falls"},{"key":"panel_direction","label":"Panel direction","type":"CHOICE","options":["South","East-West","Other"]},{"key":"electrical","label":"Electrical","type":"HEADING"},{"key":"connection_phase","label":"Connection phase","type":"CHOICE","options":["Single phase","Three phase"],"required":true},{"key":"sanctioned_load","label":"Sanctioned load","type":"NUMBER","unit":"kW"},{"key":"meter_location","label":"Meter location","type":"TEXT"},{"key":"cable_run_roof_to_inverter","label":"Cable run, roof to inverter","type":"NUMBER","unit":"m"},{"key":"earthing_available","label":"Earthing available?","type":"YES_NO"},{"key":"photos","label":"Photos","type":"HEADING"},{"key":"roof_photos","label":"Roof photos","type":"PHOTO","required":true},{"key":"meter_and_db_photos","label":"Meter and DB photos","type":"PHOTO"},{"key":"customer_signature","label":"Customer signature","type":"SIGNATURE"}]'::jsonb, 0),
  ('Maintenance checklist', 'SERVICE', '[{"key":"panels","label":"Panels","type":"HEADING"},{"key":"panels_cleaned","label":"Panels cleaned?","type":"YES_NO","required":true},{"key":"panel_condition","label":"Panel condition","type":"CHOICE","options":["Good","Dusty","Cracked or damaged"]},{"key":"inverter","label":"Inverter","type":"HEADING"},{"key":"inverter_status","label":"Inverter status","type":"CHOICE","options":["Working","Showing an error","Off"],"required":true},{"key":"error_code","label":"Error code","type":"TEXT"},{"key":"generation_today","label":"Generation today","type":"NUMBER","unit":"kWh"},{"key":"total_generation","label":"Total generation","type":"NUMBER","unit":"kWh"},{"key":"wiring","label":"Wiring","type":"HEADING"},{"key":"earthing_checked","label":"Earthing checked?","type":"YES_NO"},{"key":"cables_and_connectors","label":"Cables and connectors","type":"CHOICE","options":["Good","Loose","Burnt or damaged"]},{"key":"before_and_after_photos","label":"Before and after photos","type":"PHOTO"},{"key":"customer_signature","label":"Customer signature","type":"SIGNATURE"}]'::jsonb, 1)
) AS v(name, applies_to, fields, sort_order);
