-- 053_truck_load_sources
-- A truck may be loaded from SEVERAL stores in the same trip. Each store's share of an open load is recorded here, per product, so that when
-- the truck comes back what is left goes back to the stores it came from (the last store loaded is emptied first).
-- Additive. Existing loads are filled in from their items and their one source store.
CREATE TABLE IF NOT EXISTS truck_carton_load_sources (
  id                  SERIAL PRIMARY KEY,
  load_id             INT NOT NULL REFERENCES truck_carton_loads(id) ON DELETE CASCADE,
  product_id          INT NOT NULL REFERENCES products(id),
  source_warehouse_id INT NOT NULL REFERENCES warehouses(id),
  quantity_loaded     NUMERIC(12,3) NOT NULL CHECK (quantity_loaded > 0),
  UNIQUE (load_id, product_id, source_warehouse_id)
);
CREATE INDEX IF NOT EXISTS idx_truck_load_sources_store ON truck_carton_load_sources (source_warehouse_id);

INSERT INTO truck_carton_load_sources (load_id, product_id, source_warehouse_id, quantity_loaded)
SELECT i.load_id, i.product_id, l.source_warehouse_id, i.quantity_loaded
FROM truck_carton_load_items i JOIN truck_carton_loads l ON l.id = i.load_id
ON CONFLICT (load_id, product_id, source_warehouse_id) DO NOTHING;
