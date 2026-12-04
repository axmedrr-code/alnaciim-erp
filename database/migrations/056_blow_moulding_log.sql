-- 056_blow_moulding_log
-- Blow moulding is tracked as its own station, before the filling line: each worker's daily log records the preforms used,
-- the good empty bottles produced (put into stock in an empty-bottle store) and the bottles damaged, with a reason.
-- Up to the free allowance (default 20 pcs per worker per day) is normal damage; every piece above it is chargeable to the
-- worker at the preform's unit cost, and a Production Manager approves or waives the charge. Nothing here posts to payroll:
-- approved charges are listed per worker per month for whoever runs salaries.
CREATE TABLE IF NOT EXISTS production_workers (
  id          SERIAL PRIMARY KEY,
  code        VARCHAR(30) NOT NULL UNIQUE,
  full_name   VARCHAR(120) NOT NULL,
  station     VARCHAR(20) NOT NULL DEFAULT 'blow' CHECK (station IN ('blow', 'filling', 'labeling', 'packaging', 'other')),
  phone       VARCHAR(30),
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production_loss_rules (
  station          VARCHAR(20) PRIMARY KEY CHECK (station IN ('blow', 'filling', 'labeling', 'packaging', 'other')),
  free_allowance   NUMERIC(12,3) NOT NULL DEFAULT 20 CHECK (free_allowance >= 0),
  updated_by       INT REFERENCES users(id),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO production_loss_rules (station, free_allowance) VALUES ('blow', 20) ON CONFLICT (station) DO NOTHING;

CREATE TABLE IF NOT EXISTS blow_shift_logs (
  id                       SERIAL PRIMARY KEY,
  log_date                 DATE NOT NULL,
  shift                    VARCHAR(20),
  worker_id                INT NOT NULL REFERENCES production_workers(id),
  machine_id               INT REFERENCES machines(id),
  preform_product_id       INT NOT NULL REFERENCES products(id),
  bottle_product_id        INT NOT NULL REFERENCES products(id),
  raw_warehouse_id         INT NOT NULL REFERENCES warehouses(id),
  bottle_warehouse_id      INT NOT NULL REFERENCES warehouses(id),
  good_qty                 NUMERIC(14,3) NOT NULL CHECK (good_qty >= 0),
  damaged_qty              NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  damage_reason            TEXT,
  allowance_qty            NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (allowance_qty >= 0),
  chargeable_qty           NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (chargeable_qty >= 0),
  unit_cost                NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  charge_amount            NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (charge_amount >= 0),
  status                   VARCHAR(20) NOT NULL DEFAULT 'recorded'
                           CHECK (status IN ('recorded', 'charge_approved', 'charge_waived', 'voided')),
  decision_note            TEXT,
  decided_by               INT REFERENCES users(id),
  decided_at               TIMESTAMPTZ,
  recorded_by              INT NOT NULL REFERENCES users(id),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (good_qty + damaged_qty > 0)
);
-- One live log per worker per day, so the daily allowance is applied once.
CREATE UNIQUE INDEX IF NOT EXISTS uq_blow_shift_logs_worker_day ON blow_shift_logs (worker_id, log_date) WHERE status <> 'voided';
CREATE INDEX IF NOT EXISTS idx_blow_shift_logs_date ON blow_shift_logs (log_date);

ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_reference_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_reference_type_check
  CHECK (reference_type IN ('purchase','production','sales','maintenance','transfer','adjustment','tanker_load','issue','blow_log'));
