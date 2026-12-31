-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "doc_fields" JSONB NOT NULL DEFAULT '{}';


-- The starter site survey form also asks for a 360° video of the roof.
UPDATE "form_templates" t SET "fields" = (
  SELECT jsonb_agg(e ORDER BY ord) FROM (
    SELECT x AS e, o::numeric AS ord FROM jsonb_array_elements(t."fields") WITH ORDINALITY a(x, o)
    UNION ALL SELECT '{"key":"roof_360_video","label":"Roof 360° video","type":"VIDEO","hint":"Walk round the roof slowly, filming every side and anything that casts shade"}'::jsonb,
      COALESCE((SELECT o FROM jsonb_array_elements(t."fields") WITH ORDINALITY b(y, o) WHERE y->>'key' = 'roof_photos') + 0.5, 1000)
  ) s
)
WHERE t."applies_to" = 'SURVEY' AND t."name" = 'Site survey'
  AND jsonb_typeof(t."fields") = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t."fields") z WHERE z->>'type' = 'VIDEO');
