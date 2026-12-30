-- DropIndex
DROP INDEX "lead_documents_lead_id_name_key";

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "closure_doc_files" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "lead_documents" ADD COLUMN     "part" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "location_link" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "lead_documents_lead_id_name_part_key" ON "lead_documents"("lead_id", "name", "part");


-- Companies that never set a document checklist get the standard one.
UPDATE "companies" SET
  "closure_docs" = ARRAY['Aadhaar card front','Aadhaar card back','PAN card','Latest electricity bill','Bank passbook or cancelled cheque','Land tax copy','Geotagged property photo'],
  "closure_docs_optional" = ARRAY['PAN card','Bank passbook or cancelled cheque','Land tax copy','Geotagged property photo']
WHERE cardinality("closure_docs") = 0;

-- The electricity bill is collected as two photos.
UPDATE "companies" SET "closure_doc_files" = '{"Latest electricity bill": 2}'::jsonb
WHERE 'Latest electricity bill' = ANY("closure_docs") AND "closure_doc_files" = '{}'::jsonb;

-- The starter site survey form also asks for the KSEB details, UG cable and the proposed panel and inverter spots.
UPDATE "form_templates" t SET "fields" = (
  SELECT jsonb_agg(e ORDER BY ord) FROM (
    SELECT x AS e, o::numeric AS ord FROM jsonb_array_elements(t."fields") WITH ORDINALITY a(x, o)
    UNION ALL SELECT '{"key":"customer_and_kseb","label":"Customer and KSEB","type":"HEADING"}'::jsonb, 0.1
    UNION ALL SELECT '{"key":"kseb_consumer_number","label":"KSEB consumer number","type":"TEXT","hint":"From the electricity bill"}'::jsonb, 0.2
    UNION ALL SELECT '{"key":"phone_registered_with_kseb","label":"Phone registered with KSEB","type":"TEXT"}'::jsonb, 0.3
    UNION ALL SELECT '{"key":"customer_email","label":"Customer email","type":"TEXT"}'::jsonb, 0.4
    UNION ALL SELECT '{"key":"ug_cable_needed","label":"UG cable needed?","type":"YES_NO","hint":"Underground cable from the roof or array to the inverter or meter"}'::jsonb,
      COALESCE((SELECT o FROM jsonb_array_elements(t."fields") WITH ORDINALITY b(y, o) WHERE y->>'key' = 'cable_run_roof_to_inverter') + 0.5, 1000)
    UNION ALL SELECT '{"key":"proposed_panel_location","label":"Proposed panel location","type":"PHOTO"}'::jsonb,
      COALESCE((SELECT o FROM jsonb_array_elements(t."fields") WITH ORDINALITY b(y, o) WHERE y->>'key' = 'customer_signature') - 0.6, 1001)
    UNION ALL SELECT '{"key":"proposed_inverter_location","label":"Proposed inverter location","type":"PHOTO"}'::jsonb,
      COALESCE((SELECT o FROM jsonb_array_elements(t."fields") WITH ORDINALITY b(y, o) WHERE y->>'key' = 'customer_signature') - 0.5, 1002)
  ) s
)
WHERE t."applies_to" = 'SURVEY' AND t."name" = 'Site survey'
  AND jsonb_typeof(t."fields") = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."fields") z WHERE z->>'key' IN ('kseb_consumer_number', 'ug_cable_needed', 'proposed_panel_location'));
