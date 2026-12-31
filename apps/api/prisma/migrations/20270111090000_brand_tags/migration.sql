-- Microtek and V-Guard also make panels; Solaire is an inverter brand. Only adds a tag a company has not got yet.
UPDATE "companies" c SET "item_brands" = (
  SELECT jsonb_agg(
    CASE
      WHEN b->>'name' IN ('Microtek', 'V-Guard') AND NOT (b->'categories') ? 'Solar Panel'
        THEN jsonb_set(b, '{categories}', '["Solar Panel"]'::jsonb || (b->'categories'))
      WHEN b->>'name' = 'Solaire' AND jsonb_array_length(b->'categories') = 0
        THEN jsonb_set(b, '{categories}', '["Inverter"]'::jsonb)
      ELSE b
    END ORDER BY ord)
  FROM jsonb_array_elements(c."item_brands") WITH ORDINALITY AS t(b, ord)
)
WHERE jsonb_array_length(c."item_brands") > 0
  AND 'Solar Panel' = ANY (c."item_categories");
