-- 052_drop_carton_litres
-- products.carton_litres (migration 045) was never used by any screen or report: nothing reads or writes it. It is removed.
-- Idempotent: safe to run again.
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_carton_litres_positive;
ALTER TABLE products DROP COLUMN IF EXISTS carton_litres;
