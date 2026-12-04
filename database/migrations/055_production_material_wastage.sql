-- 055_production_material_wastage (first added as 044; renumbered because 044_truck_crew_sales also took 044.
-- Safe to run where the 044 file was already applied: every statement is IF NOT EXISTS / guarded.)
-- Each raw material can be lost in a different amount during a batch (e.g. 20 preforms at the blow machine, 30 labels at labeling,
-- 50 caps at filling). The completion now records, per material: what the BOM required for the output, what was additionally
-- wasted, at which stage and why. quantity_used stays the total taken from stock (= standard_qty + wasted_qty when a BOM is used).
-- Additive only: existing rows keep standard_qty / stage / reason NULL and wasted_qty 0.
ALTER TABLE production_batch_materials ADD COLUMN IF NOT EXISTS standard_qty NUMERIC(14,3);
ALTER TABLE production_batch_materials ADD COLUMN IF NOT EXISTS wasted_qty NUMERIC(14,3) NOT NULL DEFAULT 0;
ALTER TABLE production_batch_materials ADD COLUMN IF NOT EXISTS wastage_stage VARCHAR(20);
ALTER TABLE production_batch_materials ADD COLUMN IF NOT EXISTS wastage_reason TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_batch_materials_wasted_nonneg') THEN
    ALTER TABLE production_batch_materials ADD CONSTRAINT production_batch_materials_wasted_nonneg CHECK (wasted_qty >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_batch_materials_wastage_stage') THEN
    ALTER TABLE production_batch_materials ADD CONSTRAINT production_batch_materials_wastage_stage
      CHECK (wastage_stage IS NULL OR wastage_stage IN ('blow', 'filling', 'labeling', 'packaging', 'other'));
  END IF;
END $$;
