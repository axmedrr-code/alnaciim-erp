-- 047_truck_loads_kind
-- A truck can carry bottled water (cartons) and ice. Each kind has its own load on the truck: one open load per truck AND kind, so the truck
-- can be loaded with both at the same time and each is received back on its own. Existing loads are bottled water.
ALTER TABLE truck_carton_loads ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'bottled_water';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'truck_carton_loads_kind_check') THEN
    ALTER TABLE truck_carton_loads ADD CONSTRAINT truck_carton_loads_kind_check CHECK (kind IN ('bottled_water', 'ice'));
  END IF;
END $$;
DROP INDEX IF EXISTS idx_truck_carton_one_open;
CREATE UNIQUE INDEX IF NOT EXISTS idx_truck_carton_one_open_kind ON truck_carton_loads (truck_id, kind) WHERE status = 'loaded';
