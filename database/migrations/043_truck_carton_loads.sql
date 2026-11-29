-- 043_truck_carton_loads
-- Bottled water (cartons) carried on a truck. Each truck has its own stock place (a warehouse "Truck <plate> (cartons)", created when the
-- truck is first loaded): loading moves the cartons from the store to that place, a sale from the truck is an ordinary Retail sale that
-- takes the cartons from it, and the return moves what the Storekeeper counts back to the store. What is on the truck is therefore always
-- the real stock of that place. A load records who loaded what, when, and how it ended.
ALTER TABLE trucks ADD COLUMN IF NOT EXISTS cargo_warehouse_id INT REFERENCES warehouses(id);

CREATE TABLE IF NOT EXISTS truck_carton_loads (
  id                  SERIAL PRIMARY KEY,
  truck_id            INT NOT NULL REFERENCES trucks(id),
  source_warehouse_id INT NOT NULL REFERENCES warehouses(id),
  status              VARCHAR(12) NOT NULL DEFAULT 'loaded' CHECK (status IN ('loaded', 'returned')),
  loaded_by           INT NOT NULL REFERENCES users(id),
  loaded_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  returned_by         INT REFERENCES users(id),
  returned_at         TIMESTAMPTZ,
  notes               TEXT
);
-- one open load per truck: loading again while it is open adds to it
CREATE UNIQUE INDEX IF NOT EXISTS idx_truck_carton_one_open ON truck_carton_loads (truck_id) WHERE status = 'loaded';
CREATE INDEX IF NOT EXISTS idx_truck_carton_source ON truck_carton_loads (source_warehouse_id, status);

CREATE TABLE IF NOT EXISTS truck_carton_load_items (
  id                SERIAL PRIMARY KEY,
  load_id           INT NOT NULL REFERENCES truck_carton_loads(id) ON DELETE CASCADE,
  product_id        INT NOT NULL REFERENCES products(id),
  quantity_loaded   NUMERIC(12,3) NOT NULL CHECK (quantity_loaded > 0),
  -- filled when the Storekeeper receives the truck back
  quantity_sold     NUMERIC(12,3),
  quantity_returned NUMERIC(12,3),
  quantity_short    NUMERIC(12,3),
  UNIQUE (load_id, product_id)
);
