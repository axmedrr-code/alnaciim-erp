-- 045_product_carton_litres
-- Cartons of bottled water come in different sizes (330ml x 24, 500ml x 24, 1L x 12, 1.5L x 12, 5L x 4, 3.8L x 4 ...). To know how much water a truck
-- really carries, and to compare it with the capacity of the truck (in liters), each carton product records the liters in ONE carton.
-- Additive: the column is nullable; a product without it simply has no liters figure.
ALTER TABLE products ADD COLUMN IF NOT EXISTS carton_litres NUMERIC(10,3);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_carton_litres_positive') THEN
    ALTER TABLE products ADD CONSTRAINT products_carton_litres_positive CHECK (carton_litres IS NULL OR carton_litres > 0);
  END IF;
END $$;

-- Fill it from the product name where the name says it: "Bottled Water 500ml (24-pack)" = 0.5 L x 24 = 12 L; "... 3.8L (4-pack)" = 15.2 L.
-- Only products that have no figure yet; a figure someone entered is never overwritten.
UPDATE products p SET carton_litres = ROUND(x.l, 3)
FROM (
  SELECT id, (m[1]::numeric * CASE WHEN lower(m[2]) = 'ml' THEN 0.001 ELSE 1 END * m[3]::numeric) AS l
  FROM (SELECT id, regexp_match(name, '(\d+(?:\.\d+)?)\s*(ml|l)\M.*\((\d+)-pack\)', 'i') AS m FROM products) s
  WHERE m IS NOT NULL
) x
WHERE p.id = x.id AND p.carton_litres IS NULL AND x.l > 0;
