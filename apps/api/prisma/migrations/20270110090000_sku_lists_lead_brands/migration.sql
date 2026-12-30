-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "item_brands" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "item_categories" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "battery_brand" TEXT,
ADD COLUMN     "inverter_brand" TEXT,
ADD COLUMN     "panel_brand" TEXT;


-- Standard SKU lists for every company, plus the categories and brands its items already use.
UPDATE "companies" c SET "item_categories" = ARRAY['Battery','Cable','Earthing Kit','Electrical Kit','Inverter','Mounting Kit','Solar Panel']
  || COALESCE((SELECT array_agg(DISTINCT btrim(i."category")) FROM "items" i WHERE i."company_id" = c."id" AND btrim(coalesce(i."category", '')) <> ''
       AND lower(btrim(i."category")) NOT IN ('battery','cable','earthing kit','electrical kit','inverter','mounting kit','solar panel')), ARRAY[]::text[])
WHERE cardinality(c."item_categories") = 0;

UPDATE "companies" c SET "item_brands" = '[
  {"name":"Adani","categories":["Solar Panel"]},
  {"name":"Waaree","categories":["Solar Panel"]},
  {"name":"Adani / Waaree","categories":["Solar Panel"]},
  {"name":"Deye","categories":["Inverter","Battery"]},
  {"name":"Enphase IQ8P","categories":["Inverter"]},
  {"name":"Hoymiles","categories":["Inverter"]},
  {"name":"Microtek","categories":["Inverter","Battery"]},
  {"name":"Panasonic","categories":["Solar Panel","Battery"]},
  {"name":"Solaire","categories":[]},
  {"name":"V-Guard","categories":["Inverter","Battery","Cable"]}
]'::jsonb || COALESCE((SELECT jsonb_agg(jsonb_build_object('name', b, 'categories', '[]'::jsonb)) FROM (
    SELECT DISTINCT btrim(i."brand") AS b FROM "items" i WHERE i."company_id" = c."id" AND btrim(coalesce(i."brand", '')) <> ''
      AND lower(btrim(i."brand")) NOT IN ('adani','waaree','adani / waaree','deye','enphase iq8p','hoymiles','microtek','panasonic','solaire','v-guard')) u), '[]'::jsonb)
WHERE c."item_brands" = '[]'::jsonb;
