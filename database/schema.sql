-- =====================================================================
-- Alnaciim Water Company — Inventory & Manufacturing ERP
-- PostgreSQL schema (matches docs/DESIGN.md section 2)
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- USERS & ROLES
-- ---------------------------------------------------------------------

CREATE TABLE roles (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(50) UNIQUE NOT NULL,
    description TEXT
);

CREATE TABLE warehouses (
    id          SERIAL PRIMARY KEY,
    code        VARCHAR(20) UNIQUE NOT NULL,
    name        VARCHAR(100) NOT NULL,
    type        VARCHAR(30) NOT NULL CHECK (type IN ('raw_material','finished_goods','spare_parts','general')),
    location    VARCHAR(200),
    manager_id  INT,
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id                     SERIAL PRIMARY KEY,
    employee_code          VARCHAR(20) UNIQUE NOT NULL,
    full_name              VARCHAR(120) NOT NULL,
    email                  VARCHAR(120) UNIQUE NOT NULL,
    password_hash          VARCHAR(255) NOT NULL,
    role_id                INT NOT NULL REFERENCES roles(id),
    department             VARCHAR(50),
    phone                  VARCHAR(30),
    assigned_warehouse_id  INT REFERENCES warehouses(id),
    is_active              BOOLEAN NOT NULL DEFAULT true,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE warehouses ADD CONSTRAINT fk_warehouses_manager
    FOREIGN KEY (manager_id) REFERENCES users(id);

-- ---------------------------------------------------------------------
-- PRODUCTS & CATEGORIES
-- ---------------------------------------------------------------------

CREATE TABLE categories (
    id           SERIAL PRIMARY KEY,
    name         VARCHAR(100) NOT NULL,
    parent_id    INT REFERENCES categories(id),
    product_type VARCHAR(20) NOT NULL CHECK (product_type IN ('raw_material','finished_good','spare_part'))
);

CREATE TABLE products (
    id             SERIAL PRIMARY KEY,
    sku            VARCHAR(30) UNIQUE NOT NULL,
    barcode        VARCHAR(50) UNIQUE,
    name           VARCHAR(150) NOT NULL,
    category_id    INT NOT NULL REFERENCES categories(id),
    product_type   VARCHAR(20) NOT NULL CHECK (product_type IN ('raw_material','finished_good','spare_part')),
    unit           VARCHAR(20) NOT NULL,
    unit_cost      NUMERIC(12,2) NOT NULL DEFAULT 0,
    unit_price     NUMERIC(12,2) NOT NULL DEFAULT 0,
    reorder_level  NUMERIC(12,2) NOT NULL DEFAULT 0,
    reorder_qty    NUMERIC(12,2) NOT NULL DEFAULT 0,
    is_active      BOOLEAN NOT NULL DEFAULT true,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_products_category ON products(category_id);
CREATE INDEX idx_products_type ON products(product_type);

-- ---------------------------------------------------------------------
-- INVENTORY: STOCK LEVELS & MOVEMENTS
-- ---------------------------------------------------------------------

CREATE TABLE stock_levels (
    id           SERIAL PRIMARY KEY,
    product_id   INT NOT NULL REFERENCES products(id),
    warehouse_id INT NOT NULL REFERENCES warehouses(id),
    quantity     NUMERIC(14,3) NOT NULL DEFAULT 0,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (product_id, warehouse_id)
);

CREATE TABLE stock_movements (
    id                    BIGSERIAL PRIMARY KEY,
    product_id            INT NOT NULL REFERENCES products(id),
    warehouse_id          INT NOT NULL REFERENCES warehouses(id),
    movement_type         VARCHAR(20) NOT NULL CHECK (movement_type IN ('IN','OUT','TRANSFER_IN','TRANSFER_OUT','ADJUSTMENT')),
    quantity              NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
    reference_type        VARCHAR(30) CHECK (reference_type IN ('purchase','production','sales','maintenance','transfer','adjustment')),
    reference_id          INT,
    related_warehouse_id  INT REFERENCES warehouses(id),
    performed_by          INT NOT NULL REFERENCES users(id),
    notes                 TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_stock_movements_product ON stock_movements(product_id);
CREATE INDEX idx_stock_movements_warehouse ON stock_movements(warehouse_id);
CREATE INDEX idx_stock_movements_reference ON stock_movements(reference_type, reference_id);
CREATE INDEX idx_stock_movements_created_at ON stock_movements(created_at);

-- ---------------------------------------------------------------------
-- PRODUCTION
-- ---------------------------------------------------------------------

CREATE TABLE machines (
    id             SERIAL PRIMARY KEY,
    code           VARCHAR(30) UNIQUE NOT NULL,
    name           VARCHAR(100) NOT NULL,
    type           VARCHAR(30) NOT NULL CHECK (type IN ('RO_PLANT','FILLING_LINE','ICE_MACHINE','PACKAGING','GENERATOR','VEHICLE')),
    warehouse_id   INT REFERENCES warehouses(id),
    purchase_date  DATE,
    status         VARCHAR(20) NOT NULL DEFAULT 'operational' CHECK (status IN ('operational','under_maintenance','breakdown','retired')),
    specifications JSONB
);

CREATE TABLE production_batches (
    id                      SERIAL PRIMARY KEY,
    batch_number            VARCHAR(30) UNIQUE NOT NULL,
    production_type         VARCHAR(20) NOT NULL CHECK (production_type IN ('RO_WATER','BOTTLING','ICE')),
    product_id              INT REFERENCES products(id),
    machine_id              INT NOT NULL REFERENCES machines(id),
    planned_qty             NUMERIC(14,3) NOT NULL DEFAULT 0,
    actual_qty              NUMERIC(14,3),
    unit                    VARCHAR(20) NOT NULL,
    shift                   VARCHAR(10) CHECK (shift IN ('Morning','Afternoon','Night')),
    start_time              TIMESTAMPTZ,
    end_time                TIMESTAMPTZ,
    supervisor_id           INT NOT NULL REFERENCES users(id),
    status                  VARCHAR(20) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','completed','cancelled')),
    destination_warehouse_id INT REFERENCES warehouses(id),
    notes                   TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_production_batches_date ON production_batches(start_time);
CREATE INDEX idx_production_batches_status ON production_batches(status);

CREATE TABLE production_batch_materials (
    id             SERIAL PRIMARY KEY,
    batch_id       INT NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
    product_id     INT NOT NULL REFERENCES products(id),
    quantity_used  NUMERIC(14,3) NOT NULL,
    warehouse_id   INT NOT NULL REFERENCES warehouses(id)
);

CREATE TABLE machine_usage_logs (
    id               SERIAL PRIMARY KEY,
    machine_id       INT NOT NULL REFERENCES machines(id),
    log_date         DATE NOT NULL,
    shift            VARCHAR(10),
    hours_used       NUMERIC(5,2) NOT NULL DEFAULT 0,
    output_quantity  NUMERIC(14,3),
    output_unit      VARCHAR(20),
    operator_id      INT NOT NULL REFERENCES users(id),
    notes            TEXT
);

CREATE INDEX idx_machine_usage_logs_machine_date ON machine_usage_logs(machine_id, log_date);

CREATE TABLE downtime_logs (
    id           SERIAL PRIMARY KEY,
    machine_id   INT NOT NULL REFERENCES machines(id),
    start_time   TIMESTAMPTZ NOT NULL,
    end_time     TIMESTAMPTZ,
    category     VARCHAR(30) NOT NULL CHECK (category IN ('breakdown','scheduled_maintenance','power_outage','other')),
    reason       TEXT,
    reported_by  INT NOT NULL REFERENCES users(id),
    resolved_by  INT REFERENCES users(id)
);

CREATE INDEX idx_downtime_logs_machine ON downtime_logs(machine_id);

-- ---------------------------------------------------------------------
-- MAINTENANCE
-- ---------------------------------------------------------------------

CREATE TABLE maintenance_schedules (
    id               SERIAL PRIMARY KEY,
    machine_id       INT NOT NULL REFERENCES machines(id),
    maintenance_type VARCHAR(20) NOT NULL CHECK (maintenance_type IN ('preventive','corrective')),
    frequency_days   INT,
    last_done_date   DATE,
    next_due_date    DATE,
    assigned_to      INT REFERENCES users(id),
    description      TEXT
);

CREATE INDEX idx_maintenance_schedules_due ON maintenance_schedules(next_due_date);

CREATE TABLE maintenance_logs (
    id            SERIAL PRIMARY KEY,
    machine_id    INT NOT NULL REFERENCES machines(id),
    schedule_id   INT REFERENCES maintenance_schedules(id),
    downtime_id   INT REFERENCES downtime_logs(id),
    type          VARCHAR(20) NOT NULL CHECK (type IN ('preventive','corrective','breakdown_repair')),
    performed_by  INT NOT NULL REFERENCES users(id),
    log_date      DATE NOT NULL DEFAULT CURRENT_DATE,
    description   TEXT,
    cost          NUMERIC(12,2) DEFAULT 0,
    status        VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed'))
);

CREATE TABLE maintenance_parts_used (
    id                  SERIAL PRIMARY KEY,
    maintenance_log_id  INT NOT NULL REFERENCES maintenance_logs(id) ON DELETE CASCADE,
    product_id          INT NOT NULL REFERENCES products(id),
    quantity            NUMERIC(12,3) NOT NULL,
    warehouse_id        INT NOT NULL REFERENCES warehouses(id)
);

-- ---------------------------------------------------------------------
-- SALES & DISTRIBUTION
-- ---------------------------------------------------------------------

CREATE TABLE customers (
    id                 SERIAL PRIMARY KEY,
    code               VARCHAR(20) UNIQUE NOT NULL,
    name               VARCHAR(150) NOT NULL,
    type               VARCHAR(20) NOT NULL CHECK (type IN ('retail','wholesale','distributor','tanker')),
    phone              VARCHAR(30),
    email              VARCHAR(120),
    address            VARCHAR(200),
    city               VARCHAR(80),
    credit_limit       NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_terms_days INT NOT NULL DEFAULT 0,
    sales_rep_id       INT REFERENCES users(id),
    is_active          BOOLEAN NOT NULL DEFAULT true,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE price_lists (
    id               SERIAL PRIMARY KEY,
    product_id       INT NOT NULL REFERENCES products(id),
    customer_type    VARCHAR(20) NOT NULL CHECK (customer_type IN ('retail','wholesale','distributor','tanker')),
    unit_price       NUMERIC(12,2) NOT NULL,
    effective_from   DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_to     DATE
);

CREATE INDEX idx_price_lists_product_type ON price_lists(product_id, customer_type);

CREATE TABLE sales_orders (
    id             SERIAL PRIMARY KEY,
    order_number   VARCHAR(30) UNIQUE NOT NULL,
    customer_id    INT NOT NULL REFERENCES customers(id),
    order_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    delivery_date  DATE,
    sales_rep_id   INT REFERENCES users(id),
    status         VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','dispatched','delivered','cancelled')),
    payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid')),
    subtotal       NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax            NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    notes          TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sales_orders_customer ON sales_orders(customer_id);
CREATE INDEX idx_sales_orders_status ON sales_orders(status);
CREATE INDEX idx_sales_orders_date ON sales_orders(order_date);

CREATE TABLE sales_order_items (
    id              SERIAL PRIMARY KEY,
    sales_order_id  INT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
    product_id      INT NOT NULL REFERENCES products(id),
    quantity        NUMERIC(12,3) NOT NULL,
    unit_price      NUMERIC(12,2) NOT NULL,
    discount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    subtotal        NUMERIC(12,2) NOT NULL
);

CREATE TABLE trucks (
    id                  SERIAL PRIMARY KEY,
    plate_number        VARCHAR(20) UNIQUE NOT NULL,
    model               VARCHAR(60),
    capacity            NUMERIC(10,2),
    capacity_unit       VARCHAR(20),
    status              VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','maintenance','inactive')),
    assigned_driver_id  INT REFERENCES users(id)
);

CREATE TABLE deliveries (
    id               SERIAL PRIMARY KEY,
    sales_order_id   INT NOT NULL REFERENCES sales_orders(id),
    truck_id         INT NOT NULL REFERENCES trucks(id),
    driver_id        INT NOT NULL REFERENCES users(id),
    dispatch_time    TIMESTAMPTZ,
    delivery_time    TIMESTAMPTZ,
    status           VARCHAR(20) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_transit','delivered','failed')),
    delivery_address TEXT,
    last_known_lat   NUMERIC(9,6),
    last_known_lng   NUMERIC(9,6),
    pod_reference    VARCHAR(100)
);

CREATE INDEX idx_deliveries_status ON deliveries(status);

CREATE TABLE payments (
    id                SERIAL PRIMARY KEY,
    sales_order_id    INT NOT NULL REFERENCES sales_orders(id),
    amount            NUMERIC(12,2) NOT NULL,
    payment_date      DATE NOT NULL DEFAULT CURRENT_DATE,
    method            VARCHAR(20) NOT NULL CHECK (method IN ('cash','bank_transfer','cheque','credit')),
    reference_number  VARCHAR(60),
    recorded_by       INT NOT NULL REFERENCES users(id)
);

-- ---------------------------------------------------------------------
-- PROCUREMENT
-- ---------------------------------------------------------------------

CREATE TABLE suppliers (
    id              SERIAL PRIMARY KEY,
    code            VARCHAR(20) UNIQUE NOT NULL,
    name            VARCHAR(150) NOT NULL,
    category        VARCHAR(30) CHECK (category IN ('raw_material','packaging','spare_part','chemicals')),
    contact_person  VARCHAR(120),
    phone           VARCHAR(30),
    email           VARCHAR(120),
    address         VARCHAR(200),
    rating          NUMERIC(3,2) NOT NULL DEFAULT 0,
    is_active       BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE purchase_orders (
    id             SERIAL PRIMARY KEY,
    po_number      VARCHAR(30) UNIQUE NOT NULL,
    supplier_id    INT NOT NULL REFERENCES suppliers(id),
    order_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    expected_date  DATE,
    status         VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','partially_received','received','cancelled')),
    total_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_by     INT NOT NULL REFERENCES users(id),
    notes          TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_purchase_orders_supplier ON purchase_orders(supplier_id);
CREATE INDEX idx_purchase_orders_status ON purchase_orders(status);

CREATE TABLE purchase_items (
    id                  SERIAL PRIMARY KEY,
    purchase_order_id   INT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id          INT NOT NULL REFERENCES products(id),
    quantity_ordered    NUMERIC(14,3) NOT NULL,
    quantity_received   NUMERIC(14,3) NOT NULL DEFAULT 0,
    unit_cost           NUMERIC(12,2) NOT NULL,
    subtotal            NUMERIC(12,2) NOT NULL
);

CREATE TABLE goods_receipts (
    id                  SERIAL PRIMARY KEY,
    purchase_order_id   INT NOT NULL REFERENCES purchase_orders(id),
    received_date       DATE NOT NULL DEFAULT CURRENT_DATE,
    received_by         INT NOT NULL REFERENCES users(id),
    warehouse_id        INT NOT NULL REFERENCES warehouses(id),
    notes               TEXT
);

CREATE TABLE goods_receipt_items (
    id                  SERIAL PRIMARY KEY,
    goods_receipt_id    INT NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
    purchase_item_id    INT NOT NULL REFERENCES purchase_items(id),
    quantity_received   NUMERIC(14,3) NOT NULL,
    condition           VARCHAR(20) NOT NULL DEFAULT 'good' CHECK (condition IN ('good','damaged'))
);

CREATE TABLE supplier_performance (
    id                 SERIAL PRIMARY KEY,
    supplier_id        INT NOT NULL REFERENCES suppliers(id),
    purchase_order_id  INT NOT NULL REFERENCES purchase_orders(id),
    on_time_delivery   BOOLEAN NOT NULL,
    quality_rating     INT NOT NULL CHECK (quality_rating BETWEEN 1 AND 5),
    notes              TEXT,
    evaluated_by       INT NOT NULL REFERENCES users(id),
    evaluated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- FINANCE (LIGHT)
-- ---------------------------------------------------------------------

CREATE TABLE expense_categories (
    id    SERIAL PRIMARY KEY,
    name  VARCHAR(100) NOT NULL,
    type  VARCHAR(30) NOT NULL CHECK (type IN ('production','logistics','admin','maintenance','utilities'))
);

CREATE TABLE expenses (
    id                       SERIAL PRIMARY KEY,
    category_id              INT NOT NULL REFERENCES expense_categories(id),
    amount                   NUMERIC(12,2) NOT NULL,
    expense_date             DATE NOT NULL DEFAULT CURRENT_DATE,
    description              TEXT,
    related_reference_type   VARCHAR(30),
    related_reference_id     INT,
    recorded_by              INT NOT NULL REFERENCES users(id)
);

CREATE INDEX idx_expenses_date ON expenses(expense_date);
CREATE INDEX idx_expenses_category ON expenses(category_id);

-- ---------------------------------------------------------------------
-- BONUS / FUTURE
-- ---------------------------------------------------------------------

CREATE TABLE iot_sensor_readings (
    id            BIGSERIAL PRIMARY KEY,
    machine_id    INT NOT NULL REFERENCES machines(id),
    reading_type  VARCHAR(30) NOT NULL,
    value         NUMERIC(12,4) NOT NULL,
    unit          VARCHAR(20),
    recorded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_iot_readings_machine_time ON iot_sensor_readings(machine_id, recorded_at);

CREATE TABLE audit_logs (
    id           BIGSERIAL PRIMARY KEY,
    user_id      INT REFERENCES users(id),
    action       VARCHAR(20) NOT NULL CHECK (action IN ('CREATE','UPDATE','DELETE')),
    entity_type  VARCHAR(50) NOT NULL,
    entity_id    INT,
    old_value    JSONB,
    new_value    JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =====================================================================
-- BULK WATER TANKER OPERATIONS (see migrations/002_bulk_water_operations.sql)
-- =====================================================================

-- ---------------------------------------------------------------------
-- CUSTOMER TANK MANAGEMENT
-- ---------------------------------------------------------------------

CREATE TABLE customer_tanks (
    id              SERIAL PRIMARY KEY,
    tank_code       VARCHAR(30) UNIQUE NOT NULL,
    customer_id     INT NOT NULL REFERENCES customers(id),
    tank_type       VARCHAR(30) NOT NULL CHECK (tank_type IN ('tank','drum','underground_reservoir')),
    capacity_liters NUMERIC(10,2) NOT NULL,
    barcode         VARCHAR(50) UNIQUE,
    location        VARCHAR(200),
    installed_date  DATE,
    status          VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
    notes           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_customer_tanks_customer ON customer_tanks(customer_id);

CREATE TABLE tank_maintenance_logs (
    id            SERIAL PRIMARY KEY,
    tank_id       INT NOT NULL REFERENCES customer_tanks(id) ON DELETE CASCADE,
    log_date      DATE NOT NULL DEFAULT CURRENT_DATE,
    description   TEXT,
    performed_by  INT REFERENCES users(id),
    cost          NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tank_maintenance_tank ON tank_maintenance_logs(tank_id);

-- ---------------------------------------------------------------------
-- TANKER LOADING — bulk water leaves the RO storage warehouse onto a
-- truck before any delivery happens. One load can serve multiple stops.
-- ---------------------------------------------------------------------

CREATE TABLE truck_loads (
    id               SERIAL PRIMARY KEY,
    truck_id         INT NOT NULL REFERENCES trucks(id),
    product_id       INT NOT NULL REFERENCES products(id),
    warehouse_id     INT NOT NULL REFERENCES warehouses(id),
    quantity_loaded  NUMERIC(12,2) NOT NULL CHECK (quantity_loaded > 0),
    loaded_by        INT NOT NULL REFERENCES users(id),
    loaded_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    route_date       DATE NOT NULL DEFAULT CURRENT_DATE,
    status           VARCHAR(20) NOT NULL DEFAULT 'loaded' CHECK (status IN ('loaded','in_progress','completed')),
    notes            TEXT
);

CREATE INDEX idx_truck_loads_truck_date ON truck_loads(truck_id, route_date);

-- Link deliveries to a tanker load + the specific customer tank filled,
-- and capture the actual confirmed quantity (bulk water is invoiced on
-- what was actually delivered, not what was ordered).
ALTER TABLE deliveries
    ADD COLUMN truck_load_id      INT REFERENCES truck_loads(id),
    ADD COLUMN customer_tank_id   INT REFERENCES customer_tanks(id),
    ADD COLUMN quantity_delivered NUMERIC(12,2),
    ADD COLUMN signature_name     VARCHAR(120),
    ADD COLUMN confirmed_at       TIMESTAMPTZ;

CREATE INDEX idx_deliveries_truck_load ON deliveries(truck_load_id);
CREATE INDEX idx_deliveries_tank ON deliveries(customer_tank_id);

ALTER TABLE sales_orders
    ADD COLUMN delivery_fee NUMERIC(12,2) NOT NULL DEFAULT 0;

-- Widen stock_movements.reference_type so tanker loading can post its own
-- ledger entries distinct from a finished sale or a production run.
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_reference_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_reference_type_check
    CHECK (reference_type IN ('purchase','production','sales','maintenance','transfer','adjustment','tanker_load'));

-- ---------------------------------------------------------------------
-- BILL OF MATERIALS — defines how much of each raw material one unit of
-- a finished good consumes, so batch completion can auto-calculate
-- consumption instead of requiring manual entry every time.
-- ---------------------------------------------------------------------

CREATE TABLE bill_of_materials (
    id          SERIAL PRIMARY KEY,
    product_id  INT NOT NULL UNIQUE REFERENCES products(id),
    name        VARCHAR(150) NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE bom_items (
    id                       SERIAL PRIMARY KEY,
    bom_id                   INT NOT NULL REFERENCES bill_of_materials(id) ON DELETE CASCADE,
    raw_material_product_id  INT NOT NULL REFERENCES products(id),
    quantity_per_unit        NUMERIC(12,4) NOT NULL CHECK (quantity_per_unit > 0)
);

CREATE INDEX idx_bom_items_bom ON bom_items(bom_id);

-- ---------------------------------------------------------------------
-- PRODUCTION WASTAGE — rejected/spoiled units during a batch, tracked
-- separately from actual_qty (good output).
-- ---------------------------------------------------------------------

ALTER TABLE production_batches
    ADD COLUMN wastage_qty   NUMERIC(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN wastage_notes TEXT;

-- =====================================================================
-- BACKUP & RESTORE AUDIT LOG (see migrations/003_backup_system.sql)
--
-- Deliberately excluded from every pg_dump (see backupService.js) so the
-- audit trail survives a restore instead of being rolled back along with
-- it. triggered_by is a plain column, NOT a FK to users(id) — a live FK
-- from a table outside the dump would block pg_restore --clean from
-- dropping/recreating the users table.
-- =====================================================================

CREATE TABLE backup_logs (
    id              SERIAL PRIMARY KEY,
    operation       VARCHAR(20) NOT NULL CHECK (operation IN ('backup', 'restore')),
    filename        VARCHAR(255),
    file_size_bytes BIGINT,
    status          VARCHAR(20) NOT NULL CHECK (status IN ('running', 'success', 'failed')),
    trigger_type    VARCHAR(20) NOT NULL CHECK (trigger_type IN ('scheduled', 'manual')),
    triggered_by    INT,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at    TIMESTAMPTZ,
    error_message   TEXT
);

CREATE INDEX idx_backup_logs_started_at ON backup_logs(started_at DESC);
CREATE INDEX idx_backup_logs_operation_status ON backup_logs(operation, status);

-- =====================================================================
-- HNO NUMBERING + QAADE SYSTEM (see migrations/004_hno_qaade_legacy_system.sql)
--
-- Preserves business concepts from the predecessor desktop customer
-- management system: HNO-based customer/invoice/transaction numbering
-- and Qaade-based route/collector/area distribution.
-- =====================================================================

CREATE TABLE hno_sequences (
    id            SERIAL PRIMARY KEY,
    sequence_type VARCHAR(30) UNIQUE NOT NULL CHECK (sequence_type IN ('customer', 'invoice', 'transaction', 'qaade')),
    prefix        VARCHAR(20) NOT NULL,
    next_value    BIGINT NOT NULL DEFAULT 1,
    padding       INT NOT NULL DEFAULT 5
);

INSERT INTO hno_sequences (sequence_type, prefix, next_value, padding) VALUES
 ('customer', 'HNO-C-', 1, 5),
 ('invoice', 'HNO-INV-', 1, 5),
 ('transaction', 'HNO-TXN-', 1, 5),
 ('qaade', 'Q-', 1, 3);

CREATE TABLE qaades (
    id           SERIAL PRIMARY KEY,
    qaade_code   VARCHAR(20) UNIQUE NOT NULL,
    name         VARCHAR(100) NOT NULL,
    area         VARCHAR(150),
    collector_id INT REFERENCES users(id),
    truck_id     INT REFERENCES trucks(id),
    status       VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    notes        TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_qaades_collector ON qaades(collector_id);

ALTER TABLE customers
    ADD COLUMN hno      VARCHAR(30) UNIQUE,
    ADD COLUMN qaade_id INT REFERENCES qaades(id),
    ADD COLUMN status   VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended', 'closed'));

CREATE INDEX idx_customers_qaade ON customers(qaade_id);
CREATE INDEX idx_customers_hno ON customers(hno);

ALTER TABLE sales_orders
    ADD COLUMN invoice_hno VARCHAR(30) UNIQUE,
    ADD COLUMN qaade_id    INT REFERENCES qaades(id),
    ADD COLUMN sale_type   VARCHAR(20) NOT NULL DEFAULT 'credit' CHECK (sale_type IN ('cash', 'credit'));

CREATE INDEX idx_sales_orders_qaade ON sales_orders(qaade_id);
CREATE INDEX idx_sales_orders_invoice_hno ON sales_orders(invoice_hno);
CREATE INDEX idx_sales_orders_sale_type ON sales_orders(sale_type);

ALTER TABLE payments
    ADD COLUMN transaction_hno VARCHAR(30) UNIQUE;

-- =====================================================================
-- FULL DOUBLE-ENTRY ACCOUNTING SYSTEM (see migrations/005_accounting_system.sql)
--
-- Replaces the "Finance (light)" expenses-only tracking with a real
-- Chart of Accounts + Journal Entries ledger. Every money-moving event
-- elsewhere in the ERP (cash/credit sale, payment received, goods
-- received, supplier payment, expense) posts a balanced journal entry
-- in the SAME transaction as the business event, so books never drift
-- out of sync with operations.
-- =====================================================================

CREATE TABLE chart_of_accounts (
    id             SERIAL PRIMARY KEY,
    code           VARCHAR(20) UNIQUE NOT NULL,
    name           VARCHAR(150) NOT NULL,
    account_type   VARCHAR(20) NOT NULL CHECK (account_type IN ('asset','liability','equity','revenue','expense')),
    parent_id      INT REFERENCES chart_of_accounts(id),
    is_system      BOOLEAN NOT NULL DEFAULT false,
    is_active      BOOLEAN NOT NULL DEFAULT true,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_coa_type ON chart_of_accounts(account_type);

CREATE OR REPLACE FUNCTION prevent_chart_account_parent_cycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE creates_cycle BOOLEAN;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id THEN
            RETURN NEW;
        END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(704301, 36);
    IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
    IF NEW.parent_id = NEW.id THEN
        RAISE EXCEPTION 'An account cannot be its own parent' USING ERRCODE = '23514';
    END IF;
    WITH RECURSIVE descendants(id) AS (
        SELECT id FROM chart_of_accounts WHERE parent_id = NEW.id
        UNION
        SELECT account.id FROM chart_of_accounts account JOIN descendants d ON account.parent_id = d.id
    )
    SELECT EXISTS (SELECT 1 FROM descendants WHERE id = NEW.parent_id) INTO creates_cycle;
    IF creates_cycle THEN
        RAISE EXCEPTION 'An account cannot use one of its descendants as its parent' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_chart_account_parent_cycle
    BEFORE INSERT OR UPDATE OF parent_id ON chart_of_accounts
    FOR EACH ROW EXECUTE FUNCTION prevent_chart_account_parent_cycle();

CREATE OR REPLACE FUNCTION prevent_system_account_deactivation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.is_system AND OLD.is_active AND NOT NEW.is_active THEN
        RAISE EXCEPTION 'System accounts cannot be deactivated' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_protect_system_account_active
    BEFORE UPDATE OF is_active ON chart_of_accounts
    FOR EACH ROW EXECUTE FUNCTION prevent_system_account_deactivation();

CREATE TABLE fiscal_years (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(50) UNIQUE NOT NULL,
    start_date  DATE NOT NULL,
    end_date    DATE NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
    closed_by   INT REFERENCES users(id),
    closed_at   TIMESTAMPTZ
);

CREATE TABLE bank_accounts (
    id               SERIAL PRIMARY KEY,
    name             VARCHAR(100) NOT NULL,
    bank_name        VARCHAR(100),
    account_number   VARCHAR(60),
    coa_account_id   INT NOT NULL UNIQUE REFERENCES chart_of_accounts(id),
    opening_balance  NUMERIC(14,2) NOT NULL DEFAULT 0,
    is_active        BOOLEAN NOT NULL DEFAULT true,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE je_sequences (
    id          SERIAL PRIMARY KEY,
    next_value  BIGINT NOT NULL DEFAULT 1
);
INSERT INTO je_sequences (next_value) VALUES (1);

CREATE TABLE journal_entries (
    id              SERIAL PRIMARY KEY,
    entry_number    VARCHAR(30) UNIQUE NOT NULL,
    entry_date      DATE NOT NULL DEFAULT CURRENT_DATE,
    description     TEXT,
    source          VARCHAR(20) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','system')),
    reference_type  VARCHAR(30),
    reference_id    INT,
    status          VARCHAR(20) NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','void')),
    created_by      INT NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_journal_entries_date ON journal_entries(entry_date);
CREATE INDEX idx_journal_entries_reference ON journal_entries(reference_type, reference_id);

CREATE TABLE journal_lines (
    id                 BIGSERIAL PRIMARY KEY,
    journal_entry_id   INT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
    account_id         INT NOT NULL REFERENCES chart_of_accounts(id),
    debit              NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
    credit             NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
    description        TEXT,
    customer_id        INT REFERENCES customers(id),
    supplier_id        INT REFERENCES suppliers(id),
    CHECK ((debit = 0 AND credit > 0) OR (debit > 0 AND credit = 0))
);

CREATE INDEX idx_journal_lines_entry ON journal_lines(journal_entry_id);
CREATE INDEX idx_journal_lines_account ON journal_lines(account_id);
CREATE INDEX idx_journal_lines_customer ON journal_lines(customer_id);
CREATE INDEX idx_journal_lines_supplier ON journal_lines(supplier_id);

CREATE TABLE budgets (
    id             SERIAL PRIMARY KEY,
    account_id     INT NOT NULL REFERENCES chart_of_accounts(id),
    fiscal_year_id INT NOT NULL REFERENCES fiscal_years(id),
    period_month   INT NOT NULL CHECK (period_month BETWEEN 1 AND 12),
    budgeted_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    UNIQUE (account_id, fiscal_year_id, period_month)
);

CREATE TABLE supplier_payments (
    id                SERIAL PRIMARY KEY,
    purchase_order_id INT NOT NULL REFERENCES purchase_orders(id),
    amount            NUMERIC(12,2) NOT NULL,
    payment_date      DATE NOT NULL DEFAULT CURRENT_DATE,
    method            VARCHAR(20) NOT NULL CHECK (method IN ('cash','bank_transfer','cheque')),
    bank_account_id   INT REFERENCES bank_accounts(id),
    reference_number  VARCHAR(60),
    recorded_by       INT NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_supplier_payments_po ON supplier_payments(purchase_order_id);

ALTER TABLE payments ADD COLUMN bank_account_id INT REFERENCES bank_accounts(id);
ALTER TABLE expenses ADD COLUMN payment_method VARCHAR(20) NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','bank_transfer','cheque'));
ALTER TABLE expenses ADD COLUMN bank_account_id INT REFERENCES bank_accounts(id);
ALTER TABLE expense_categories ADD COLUMN coa_account_id INT REFERENCES chart_of_accounts(id);

-- =====================================================================
-- DOCUMENT GOVERNANCE (see migrations/007_document_governance.sql)
--
-- Draft documents (nothing posted to the ledger/stock yet) are freely
-- editable/deletable. Once posted, they are immutable — corrections go
-- through a Reverse operation that posts an offsetting counter-entry
-- and flags the original, preserving full history.
-- =====================================================================

ALTER TABLE sales_orders DROP CONSTRAINT sales_orders_status_check;
ALTER TABLE sales_orders ADD CONSTRAINT sales_orders_status_check
    CHECK (status IN ('pending','approved','dispatched','delivered','cancelled','reversed'));

ALTER TABLE payments
    ADD COLUMN voided_at    TIMESTAMPTZ,
    ADD COLUMN voided_by    INT REFERENCES users(id),
    ADD COLUMN void_reason  TEXT;

ALTER TABLE expenses
    ADD COLUMN voided_at    TIMESTAMPTZ,
    ADD COLUMN voided_by    INT REFERENCES users(id),
    ADD COLUMN void_reason  TEXT;

ALTER TABLE purchase_orders DROP CONSTRAINT purchase_orders_status_check;
ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_status_check
    CHECK (status IN ('draft','sent','partially_received','received','cancelled','reversed'));

ALTER TABLE supplier_payments
    ADD COLUMN voided_at    TIMESTAMPTZ,
    ADD COLUMN voided_by    INT REFERENCES users(id),
    ADD COLUMN void_reason  TEXT;

ALTER TABLE production_batches DROP CONSTRAINT production_batches_status_check;
ALTER TABLE production_batches ADD CONSTRAINT production_batches_status_check
    CHECK (status IN ('planned','in_progress','completed','cancelled','reversed'));
ALTER TABLE production_batches ADD COLUMN reversed_at TIMESTAMPTZ;

ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_status_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_status_check
    CHECK (status IN ('draft','posted','void'));
ALTER TABLE journal_entries
    ADD COLUMN reverses_entry_id INT REFERENCES journal_entries(id),
    ADD COLUMN is_reversal       BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX idx_journal_entries_reverses ON journal_entries(reverses_entry_id);
CREATE UNIQUE INDEX uq_journal_entries_single_reversal
    ON journal_entries(reverses_entry_id)
    WHERE reverses_entry_id IS NOT NULL;

-- =====================================================================
-- ENTERPRISE BILLING & COST ACCOUNTING (see migrations/008_billing_cost_accounting.sql)
--
-- Cost Center dimension on every transaction, Projects, Quotations (the
-- new pre-Sales-Order step — invoices stay merged with sales_orders as
-- today), and per-Vehicle/Machine cost tracking. Additive only.
-- =====================================================================

CREATE TABLE cost_centers (
    id          SERIAL PRIMARY KEY,
    code        VARCHAR(20) UNIQUE NOT NULL,
    name        VARCHAR(100) NOT NULL,
    type        VARCHAR(30) NOT NULL CHECK (type IN
                 ('production','sales','delivery','procurement','maintenance','warehouse','hr','finance','administration')),
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE projects (
    id             SERIAL PRIMARY KEY,
    code           VARCHAR(20) UNIQUE NOT NULL,
    name           VARCHAR(150) NOT NULL,
    customer_id    INT REFERENCES customers(id),
    cost_center_id INT REFERENCES cost_centers(id),
    start_date     DATE,
    end_date       DATE,
    budget_amount  NUMERIC(14,2) NOT NULL DEFAULT 0,
    status         VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','on_hold','completed','cancelled')),
    notes          TEXT,
    created_by     INT NOT NULL REFERENCES users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_projects_customer ON projects(customer_id);
CREATE INDEX idx_projects_status ON projects(status);

ALTER TABLE journal_lines ADD COLUMN cost_center_id INT REFERENCES cost_centers(id);
ALTER TABLE journal_lines ADD COLUMN project_id     INT REFERENCES projects(id);
CREATE INDEX idx_journal_lines_cost_center ON journal_lines(cost_center_id);
CREATE INDEX idx_journal_lines_project ON journal_lines(project_id);

ALTER TABLE sales_orders ADD COLUMN cost_center_id INT REFERENCES cost_centers(id);
ALTER TABLE sales_orders ADD COLUMN project_id     INT REFERENCES projects(id);
CREATE INDEX idx_sales_orders_cost_center ON sales_orders(cost_center_id);
CREATE INDEX idx_sales_orders_project ON sales_orders(project_id);

ALTER TABLE purchase_orders ADD COLUMN cost_center_id INT REFERENCES cost_centers(id);
ALTER TABLE purchase_orders ADD COLUMN project_id     INT REFERENCES projects(id);
CREATE INDEX idx_purchase_orders_cost_center ON purchase_orders(cost_center_id);
CREATE INDEX idx_purchase_orders_project ON purchase_orders(project_id);

ALTER TABLE expenses ADD COLUMN cost_center_id INT REFERENCES cost_centers(id);
ALTER TABLE expenses ADD COLUMN project_id     INT REFERENCES projects(id);
CREATE INDEX idx_expenses_cost_center ON expenses(cost_center_id);
CREATE INDEX idx_expenses_project ON expenses(project_id);

ALTER TABLE maintenance_logs ADD COLUMN cost_center_id INT REFERENCES cost_centers(id);
ALTER TABLE production_batches ADD COLUMN cost_center_id INT REFERENCES cost_centers(id);

CREATE TABLE quotations (
    id             SERIAL PRIMARY KEY,
    quote_number   VARCHAR(30) UNIQUE NOT NULL,
    customer_id    INT NOT NULL REFERENCES customers(id),
    quote_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    valid_until    DATE,
    sales_rep_id   INT REFERENCES users(id),
    status         VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected','expired','converted')),
    subtotal       NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax            NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    cost_center_id INT REFERENCES cost_centers(id),
    project_id     INT REFERENCES projects(id),
    converted_sales_order_id INT REFERENCES sales_orders(id),
    notes          TEXT,
    created_by     INT NOT NULL REFERENCES users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_quotations_customer ON quotations(customer_id);
CREATE INDEX idx_quotations_status ON quotations(status);

CREATE TABLE quotation_items (
    id            SERIAL PRIMARY KEY,
    quotation_id  INT NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
    product_id    INT NOT NULL REFERENCES products(id),
    quantity      NUMERIC(12,3) NOT NULL,
    unit_price    NUMERIC(12,2) NOT NULL,
    discount      NUMERIC(12,2) NOT NULL DEFAULT 0,
    subtotal      NUMERIC(12,2) NOT NULL
);

CREATE TABLE vehicle_expenses (
    id              SERIAL PRIMARY KEY,
    truck_id        INT NOT NULL REFERENCES trucks(id),
    category        VARCHAR(20) NOT NULL CHECK (category IN
                     ('fuel','repairs','tires','oil','driver_salary','insurance','parking','license','other')),
    amount          NUMERIC(12,2) NOT NULL,
    expense_date    DATE NOT NULL DEFAULT CURRENT_DATE,
    odometer_km     NUMERIC(10,1),
    description     TEXT,
    cost_center_id  INT REFERENCES cost_centers(id),
    payment_method  VARCHAR(20) NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','bank_transfer','cheque')),
    bank_account_id INT REFERENCES bank_accounts(id),
    recorded_by     INT NOT NULL REFERENCES users(id),
    voided_at       TIMESTAMPTZ,
    voided_by       INT REFERENCES users(id),
    void_reason     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_vehicle_expenses_truck_date ON vehicle_expenses(truck_id, expense_date);

CREATE TABLE vehicle_expense_category_accounts (
    category       VARCHAR(20) PRIMARY KEY,
    coa_account_id INT NOT NULL REFERENCES chart_of_accounts(id)
);

CREATE TABLE machine_costs (
    id              SERIAL PRIMARY KEY,
    machine_id      INT NOT NULL REFERENCES machines(id),
    category        VARCHAR(20) NOT NULL CHECK (category IN ('fuel_power','parts','labor','other')),
    amount          NUMERIC(12,2) NOT NULL,
    cost_date       DATE NOT NULL DEFAULT CURRENT_DATE,
    description     TEXT,
    cost_center_id  INT REFERENCES cost_centers(id),
    payment_method  VARCHAR(20) NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','bank_transfer','cheque')),
    bank_account_id INT REFERENCES bank_accounts(id),
    recorded_by     INT NOT NULL REFERENCES users(id),
    voided_at       TIMESTAMPTZ,
    voided_by       INT REFERENCES users(id),
    void_reason     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_machine_costs_machine_date ON machine_costs(machine_id, cost_date);

CREATE TABLE machine_cost_category_accounts (
    category       VARCHAR(20) PRIMARY KEY,
    coa_account_id INT NOT NULL REFERENCES chart_of_accounts(id)
);

ALTER TABLE users ADD COLUMN commission_rate NUMERIC(5,2);

-- =====================================================================
-- ORGANIZATIONAL STRUCTURE (see migrations/009_org_structure.sql)
--
-- Additive, non-breaking foundation for Company/Branch/Department/
-- warehouse-hierarchy/document-attachments. Exactly one company and one
-- branch are seeded (see seed.sql) to match today's single-company
-- reality — this is not a multi-tenant rewrite.
-- =====================================================================

CREATE TABLE companies (
    id          SERIAL PRIMARY KEY,
    code        VARCHAR(20) UNIQUE NOT NULL,
    name        VARCHAR(150) NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE branches (
    id          SERIAL PRIMARY KEY,
    company_id  INT NOT NULL REFERENCES companies(id),
    code        VARCHAR(20) UNIQUE NOT NULL,
    name        VARCHAR(150) NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_branches_company ON branches(company_id);

CREATE TABLE departments (
    id             SERIAL PRIMARY KEY,
    code           VARCHAR(20) UNIQUE NOT NULL,
    name           VARCHAR(100) NOT NULL,
    cost_center_id INT REFERENCES cost_centers(id),
    branch_id      INT REFERENCES branches(id),
    manager_id     INT REFERENCES users(id),
    is_active      BOOLEAN NOT NULL DEFAULT true,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_departments_cost_center ON departments(cost_center_id);
CREATE INDEX idx_departments_branch ON departments(branch_id);

ALTER TABLE warehouses ADD COLUMN parent_warehouse_id INT REFERENCES warehouses(id);
CREATE INDEX idx_warehouses_parent ON warehouses(parent_warehouse_id);

ALTER TABLE users ADD COLUMN department_id INT REFERENCES departments(id);
ALTER TABLE users ADD COLUMN branch_id     INT REFERENCES branches(id);

ALTER TABLE journal_lines    ADD COLUMN company_id INT REFERENCES companies(id);
ALTER TABLE journal_lines    ADD COLUMN branch_id  INT REFERENCES branches(id);
CREATE INDEX idx_journal_lines_company ON journal_lines(company_id);
CREATE INDEX idx_journal_lines_branch  ON journal_lines(branch_id);

ALTER TABLE sales_orders     ADD COLUMN company_id INT REFERENCES companies(id);
ALTER TABLE sales_orders     ADD COLUMN branch_id  INT REFERENCES branches(id);
CREATE INDEX idx_sales_orders_company ON sales_orders(company_id);
CREATE INDEX idx_sales_orders_branch  ON sales_orders(branch_id);

ALTER TABLE purchase_orders  ADD COLUMN company_id INT REFERENCES companies(id);
ALTER TABLE purchase_orders  ADD COLUMN branch_id  INT REFERENCES branches(id);
CREATE INDEX idx_purchase_orders_company ON purchase_orders(company_id);
CREATE INDEX idx_purchase_orders_branch  ON purchase_orders(branch_id);

ALTER TABLE expenses         ADD COLUMN company_id INT REFERENCES companies(id);
ALTER TABLE expenses         ADD COLUMN branch_id  INT REFERENCES branches(id);
CREATE INDEX idx_expenses_company ON expenses(company_id);
CREATE INDEX idx_expenses_branch  ON expenses(branch_id);

CREATE TABLE attachments (
    id          SERIAL PRIMARY KEY,
    entity_type VARCHAR(30) NOT NULL,
    entity_id   INT NOT NULL,
    file_name   VARCHAR(255) NOT NULL,
    file_path   VARCHAR(500) NOT NULL,
    mime_type   VARCHAR(100),
    file_size   BIGINT,
    uploaded_by INT NOT NULL REFERENCES users(id),
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_attachments_entity ON attachments(entity_type, entity_id);

-- =====================================================================
-- WATER DISTRIBUTION OPERATING SYSTEM — route lifecycle
-- (see migrations/010_route_operations.sql)
-- =====================================================================

CREATE TABLE route_runs (
    id                     SERIAL PRIMARY KEY,
    qaade_id               INT REFERENCES qaades(id),
    route_date             DATE NOT NULL DEFAULT CURRENT_DATE,
    truck_id               INT NOT NULL REFERENCES trucks(id),
    driver_id              INT NOT NULL REFERENCES users(id),
    salesman_id            INT REFERENCES users(id),
    operator_id            INT NOT NULL REFERENCES users(id),
    status                 VARCHAR(20) NOT NULL DEFAULT 'planned'
                              CHECK (status IN ('planned','dispatched','in_progress','closed','cancelled')),
    dispatched_at          TIMESTAMPTZ,
    closed_at              TIMESTAMPTZ,
    cash_reconciled_at     TIMESTAMPTZ,
    water_reconciled_at    TIMESTAMPTZ,
    expenses_confirmed_at  TIMESTAMPTZ,
    approved_by            INT REFERENCES users(id),
    expected_cash          NUMERIC(12,2),
    expected_water         NUMERIC(12,2),
    returned_water         NUMERIC(12,2),
    lost_water             NUMERIC(12,2),
    created_by             INT NOT NULL REFERENCES users(id),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_route_runs_date ON route_runs(route_date);
CREATE INDEX idx_route_runs_truck ON route_runs(truck_id, route_date);
CREATE INDEX idx_route_runs_driver ON route_runs(driver_id, route_date);
CREATE INDEX idx_route_runs_operator ON route_runs(operator_id, route_date);
CREATE INDEX idx_route_runs_status ON route_runs(status);

CREATE TABLE route_stops (
    id               SERIAL PRIMARY KEY,
    route_run_id     INT NOT NULL REFERENCES route_runs(id) ON DELETE CASCADE,
    customer_id      INT NOT NULL REFERENCES customers(id),
    customer_tank_id INT REFERENCES customer_tanks(id),
    sequence_number  INT NOT NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','delivered','skipped')),
    skip_reason      TEXT,
    is_ad_hoc        BOOLEAN NOT NULL DEFAULT false,
    sales_order_id   INT REFERENCES sales_orders(id),
    delivered_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_route_stops_run ON route_stops(route_run_id, sequence_number);
CREATE INDEX idx_route_stops_status ON route_stops(route_run_id, status);

ALTER TABLE truck_loads ADD COLUMN seal_number VARCHAR(50);
ALTER TABLE truck_loads ADD COLUMN route_run_id INT REFERENCES route_runs(id);
CREATE INDEX idx_truck_loads_route_run ON truck_loads(route_run_id);

CREATE TABLE route_returns (
    id               SERIAL PRIMARY KEY,
    route_run_id     INT NOT NULL REFERENCES route_runs(id),
    warehouse_id     INT NOT NULL REFERENCES warehouses(id),
    measured_liters  NUMERIC(12,2) NOT NULL,
    received_by      INT NOT NULL REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_route_returns_run ON route_returns(route_run_id);

CREATE TABLE exceptions (
    id             SERIAL PRIMARY KEY,
    type           VARCHAR(20) NOT NULL
                      CHECK (type IN ('shortage','leakage','customer_dispute','wrong_delivery','missing_payment','damaged_goods')),
    route_run_id   INT REFERENCES route_runs(id),
    route_stop_id  INT REFERENCES route_stops(id),
    truck_id       INT REFERENCES trucks(id),
    payment_id     INT REFERENCES payments(id),
    description    TEXT,
    quantity       NUMERIC(12,2),
    amount         NUMERIC(12,2),
    status         VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','resolved')),
    raised_by      INT NOT NULL REFERENCES users(id),
    resolved_by    INT REFERENCES users(id),
    resolved_at    TIMESTAMPTZ,
    resolution_notes TEXT,
    investigation_notes TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_exceptions_route_run ON exceptions(route_run_id);
CREATE INDEX idx_exceptions_status ON exceptions(status);
CREATE INDEX idx_exceptions_type_created ON exceptions(type, created_at DESC);

ALTER TABLE audit_logs ADD COLUMN device_id VARCHAR(100);
ALTER TABLE audit_logs ADD COLUMN gps_lat NUMERIC(9,6);
ALTER TABLE audit_logs ADD COLUMN gps_lng NUMERIC(9,6);

ALTER TABLE deliveries ADD COLUMN idempotency_key VARCHAR(64) UNIQUE;
ALTER TABLE deliveries ADD COLUMN route_stop_id INT REFERENCES route_stops(id);
CREATE INDEX idx_deliveries_route_stop ON deliveries(route_stop_id);

-- =====================================================================
-- BULK WATER ORDER-DRIVEN ROUTING (see migrations/011_bulk_water_order_routing.sql)
-- =====================================================================

ALTER TABLE sales_orders ADD COLUMN customer_tank_id INT REFERENCES customer_tanks(id);
ALTER TABLE sales_orders ADD COLUMN priority VARCHAR(10) NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low','normal','high','urgent'));
CREATE INDEX idx_sales_orders_tank ON sales_orders(customer_tank_id);

-- =====================================================================
-- ROUTE PLANNING — ENTERPRISE DISPATCH SCREEN (see migrations/012_route_planning_enterprise.sql)
-- =====================================================================

ALTER TABLE route_runs ALTER COLUMN operator_id DROP NOT NULL;

ALTER TABLE route_runs ADD COLUMN route_number VARCHAR(30) UNIQUE NOT NULL DEFAULT '';

ALTER TABLE route_runs DROP CONSTRAINT route_runs_status_check;
ALTER TABLE route_runs ALTER COLUMN status SET DEFAULT 'draft';
ALTER TABLE route_runs ADD CONSTRAINT route_runs_status_check
    CHECK (status IN ('draft','ready','dispatched','in_progress','completed','closed','cancelled'));

ALTER TABLE customer_tanks ADD COLUMN latitude NUMERIC(9,6);
ALTER TABLE customer_tanks ADD COLUMN longitude NUMERIC(9,6);
ALTER TABLE warehouses ADD COLUMN latitude NUMERIC(9,6);
ALTER TABLE warehouses ADD COLUMN longitude NUMERIC(9,6);

-- =====================================================================
-- BULK WATER DISPATCH CENTER (see migrations/013_dispatch_center.sql)
-- =====================================================================

ALTER TABLE users ADD COLUMN license_number VARCHAR(50);
ALTER TABLE customer_tanks ADD COLUMN last_known_level_liters NUMERIC(10,2);
ALTER TABLE customer_tanks ADD COLUMN level_recorded_at TIMESTAMPTZ;
ALTER TABLE route_stops ADD COLUMN delivered_liters NUMERIC(10,2);
ALTER TABLE route_stops ADD COLUMN signature_name VARCHAR(120);
ALTER TABLE route_stops ADD COLUMN photo_url VARCHAR(500);
ALTER TABLE route_stops ADD COLUMN gps_lat NUMERIC(9,6);
ALTER TABLE route_stops ADD COLUMN gps_lng NUMERIC(9,6);

-- =====================================================================
-- ENTERPRISE BULK WATER DISPATCH CENTER v2 (see migrations/014_dispatch_center_v2.sql)
-- =====================================================================

ALTER TABLE trucks ADD COLUMN truck_code VARCHAR(20) UNIQUE;
UPDATE trucks SET truck_code = 'TRK-' || LPAD(id::text, 3, '0') WHERE truck_code IS NULL;
ALTER TABLE trucks ALTER COLUMN truck_code SET NOT NULL;
ALTER TABLE trucks ADD COLUMN fuel_percent NUMERIC(5,2);

-- =====================================================================
-- TANK-CENTRIC DISPATCH (see migrations/015_tank_dispatch.sql)
-- =====================================================================

ALTER TABLE customer_tanks ADD COLUMN tank_name VARCHAR(100);

-- =====================================================================
-- SIMPLIFIED DISPATCH + DELIVERY SETTLEMENT (see migrations/016_delivery_settlement.sql)
-- =====================================================================

ALTER TABLE route_runs ALTER COLUMN driver_id DROP NOT NULL;
ALTER TABLE route_runs ADD COLUMN started_at TIMESTAMPTZ;

ALTER TABLE route_stops ADD COLUMN discount NUMERIC(12,2);
ALTER TABLE route_stops ADD COLUMN discount_reason VARCHAR(200);
ALTER TABLE route_stops ADD COLUMN cash_received NUMERIC(12,2);
ALTER TABLE route_stops ADD COLUMN payment_type VARCHAR(20) CHECK (payment_type IN ('cash','credit','cash_credit'));
ALTER TABLE route_stops ADD COLUMN settlement_notes TEXT;

-- =====================================================================
-- BULK CUSTOMER & TANK IMPORT (see migrations/017_bulk_import.sql)
-- =====================================================================

ALTER TABLE customers ADD COLUMN guarantor_name VARCHAR(150);
ALTER TABLE customers ADD COLUMN guarantor_phone VARCHAR(30);
ALTER TABLE customers ADD COLUMN opening_balance NUMERIC(12,2);
ALTER TABLE customers ADD COLUMN route VARCHAR(80);

-- =====================================================================
-- HNO COMMA CLEANUP (see migrations/018_hno_comma_cleanup.sql)
-- =====================================================================

UPDATE customers
SET hno = regexp_replace(hno, '[,\s]', '', 'g')
WHERE hno ~ '^[0-9,\s]+$'
  AND hno <> regexp_replace(hno, '[,\s]', '', 'g');

-- =====================================================================
-- TRUCK LOAD DELIVERED LITERS (see migrations/019_truck_load_delivered_liters.sql)
-- =====================================================================

ALTER TABLE truck_loads ADD COLUMN delivered_liters NUMERIC(12,2) NOT NULL DEFAULT 0;

-- =====================================================================
-- TRUCK LOAD LIFECYCLE (see migrations/020_truck_load_lifecycle.sql)
-- =====================================================================

ALTER TABLE truck_loads ADD COLUMN completed_at TIMESTAMPTZ;

ALTER TABLE truck_loads DROP CONSTRAINT truck_loads_status_check;
ALTER TABLE truck_loads ADD CONSTRAINT truck_loads_status_check
  CHECK (status IN ('loaded', 'in_progress', 'completed', 'cancelled'));

CREATE UNIQUE INDEX idx_truck_loads_one_active_per_truck
  ON truck_loads (truck_id) WHERE status = 'loaded';

-- =====================================================================
-- TRUCK MANAGEMENT PERMISSIONS (see migrations/021_truck_management_permissions.sql)
-- =====================================================================

ALTER TABLE trucks ADD COLUMN notes TEXT;
ALTER TABLE trucks ADD COLUMN archived_at TIMESTAMPTZ;

-- =====================================================================
-- TRUCK STOCK RECONCILIATION (see migrations/022_truck_stock_reconciliation.sql)
-- =====================================================================

CREATE TABLE stock_reconciliations (
    id                 SERIAL PRIMARY KEY,
    truck_id           INT NOT NULL REFERENCES trucks(id),
    truck_load_id      INT NOT NULL REFERENCES truck_loads(id),
    previous_remaining NUMERIC(12,2) NOT NULL,
    actual_remaining   NUMERIC(12,2) NOT NULL,
    returned_liters    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (returned_liters >= 0),
    difference         NUMERIC(12,2) NOT NULL,
    reason             VARCHAR(30) CHECK (reason IN (
                          'delivered_not_recorded', 'spillage', 'leakage', 'returned_to_warehouse', 'other'
                       )),
    note               TEXT,
    warehouse_user_id  INT NOT NULL REFERENCES users(id),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_stock_reconciliations_truck ON stock_reconciliations(truck_id, created_at);

-- =====================================================================
-- FINISHED WATER WAREHOUSE (see migrations/023_finished_water_warehouse.sql)
-- =====================================================================

UPDATE warehouses SET name = 'Finished Water Warehouse' WHERE code = 'WH-RO-01';

ALTER TABLE warehouses DROP CONSTRAINT warehouses_type_check;
ALTER TABLE warehouses ADD CONSTRAINT warehouses_type_check
  CHECK (type IN ('raw_material', 'finished_goods', 'spare_parts', 'general', 'raw_water'));

-- =====================================================================
-- PRODUCTION QC STATUS (see migrations/024_production_qc_status.sql)
-- =====================================================================

ALTER TABLE production_batches ADD COLUMN qc_status VARCHAR(20) NOT NULL DEFAULT 'pending'
  CHECK (qc_status IN ('pending', 'passed', 'failed'));

-- =====================================================================
-- BILLING & COLLECTIONS (see migrations/025_billing_collections.sql)
-- =====================================================================

-- The 'Collector' role is inserted by seed.sql (after the other roles, so seeded role ids
-- stay Admin = 1 ... Driver = 9). Existing databases got it from migrations/025.

ALTER TABLE customers ADD COLUMN collector_id INT REFERENCES users(id);

ALTER TABLE payments ADD COLUMN notes TEXT;

ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check
  CHECK (method IN ('cash', 'bank_transfer', 'mobile_money', 'cheque', 'credit'));

CREATE TABLE follow_ups (
    id                  SERIAL PRIMARY KEY,
    customer_id         INT NOT NULL REFERENCES customers(id),
    action_type         VARCHAR(20) NOT NULL CHECK (action_type IN
                           ('call', 'sms', 'whatsapp', 'visit', 'promise_to_pay', 'reminder')),
    notes               TEXT,
    promise_amount      NUMERIC(12,2),
    promise_date        DATE,
    next_followup_date  DATE,
    completed_at        TIMESTAMPTZ,
    created_by          INT NOT NULL REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_follow_ups_customer ON follow_ups(customer_id, created_at);
CREATE INDEX idx_follow_ups_next ON follow_ups(next_followup_date) WHERE next_followup_date IS NOT NULL;

COMMIT;

-- =====================================================================
-- PROCUREMENT MANAGEMENT - phase 1 (see migrations/026_procurement_phase1_requisitions.sql)
-- =====================================================================
-- Atomic, gap-tolerant reference numbers: PR-2026-00001, QT-..., GRN-..., MIN-..., SINV-..., PV-...
CREATE TABLE procurement_counters (
    prefix      VARCHAR(8) NOT NULL,
    year        INT        NOT NULL,
    next_value  INT        NOT NULL DEFAULT 1 CHECK (next_value >= 1),
    PRIMARY KEY (prefix, year)
);

CREATE TABLE purchase_requisitions (
    id              SERIAL PRIMARY KEY,
    pr_number       VARCHAR(20) UNIQUE NOT NULL,
    department_id   INT NOT NULL REFERENCES departments(id),
    requested_by    INT NOT NULL REFERENCES users(id),
    title           VARCHAR(200) NOT NULL,
    justification   TEXT NOT NULL,
    priority        VARCHAR(10) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
    required_date   DATE,
    status          VARCHAR(24) NOT NULL DEFAULT 'draft'
                      CHECK (status IN ('draft','submitted','returned_for_revision','rejected','dept_approved','approved',
                                        'sourcing','po_issued','fulfilled','closed','cancelled')),
    estimated_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (estimated_total >= 0),
    assigned_to     INT REFERENCES users(id),                 -- Procurement Officer handling the sourcing
    cost_center_id  INT REFERENCES cost_centers(id),
    version         INT NOT NULL DEFAULT 1,                   -- bumped on every revision after a return
    submitted_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_pr_department ON purchase_requisitions(department_id);
CREATE INDEX idx_pr_requested_by ON purchase_requisitions(requested_by);
CREATE INDEX idx_pr_status ON purchase_requisitions(status);
CREATE INDEX idx_pr_assigned_to ON purchase_requisitions(assigned_to);

CREATE TABLE purchase_requisition_lines (
    id                  SERIAL PRIMARY KEY,
    requisition_id      INT NOT NULL REFERENCES purchase_requisitions(id) ON DELETE CASCADE,
    line_no             INT NOT NULL CHECK (line_no >= 1),
    product_id          INT REFERENCES products(id),          -- NULL for a non-stock item that is described instead
    item_name           VARCHAR(200) NOT NULL,
    description         TEXT,
    quantity            NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
    unit                VARCHAR(20) NOT NULL,
    estimated_unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (estimated_unit_cost >= 0),
    UNIQUE (requisition_id, line_no)
);
CREATE INDEX idx_pr_lines_requisition ON purchase_requisition_lines(requisition_id);
CREATE INDEX idx_pr_lines_product ON purchase_requisition_lines(product_id);

-- Every decision on a procurement document: who, in what role, what, when, with a signature hash of the
-- document snapshot that was approved. Append-only (see trigger below).
CREATE TABLE procurement_approvals (
    id             BIGSERIAL PRIMARY KEY,
    entity_type    VARCHAR(24) NOT NULL CHECK (entity_type IN ('requisition','purchase_order','supplier_invoice','supplier_payment')),
    entity_id      INT NOT NULL,
    step           VARCHAR(30) NOT NULL CHECK (step IN ('submission','dept_review','ops_approval','assignment','po_authorization','invoice_approval','payment_approval')),
    decision       VARCHAR(20) NOT NULL CHECK (decision IN ('submitted','approved','rejected','revision_requested','assigned','authorized','cancelled')),
    actor_id       INT NOT NULL REFERENCES users(id),
    actor_role     VARCHAR(60) NOT NULL,
    comments       TEXT,
    decided_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    signature_hash CHAR(64),                                   -- SHA-256 over the approved snapshot + actor + timestamp
    snapshot       JSONB
);
CREATE INDEX idx_proc_approvals_entity ON procurement_approvals(entity_type, entity_id);
CREATE INDEX idx_proc_approvals_actor ON procurement_approvals(actor_id);

CREATE TABLE procurement_audit_logs (
    id          BIGSERIAL PRIMARY KEY,
    entity_type VARCHAR(30) NOT NULL,
    entity_id   INT,
    action      VARCHAR(30) NOT NULL,
    actor_id    INT REFERENCES users(id),
    actor_role  VARCHAR(60),
    old_value   JSONB,
    new_value   JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_proc_audit_entity ON procurement_audit_logs(entity_type, entity_id);
CREATE INDEX idx_proc_audit_created ON procurement_audit_logs(created_at);

-- Approvals and the audit log are evidence: they can be added to but never changed or removed.
CREATE OR REPLACE FUNCTION procurement_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_proc_approvals_immutable BEFORE UPDATE OR DELETE ON procurement_approvals
  FOR EACH ROW EXECUTE FUNCTION procurement_block_mutation();
CREATE TRIGGER trg_proc_audit_immutable BEFORE UPDATE OR DELETE ON procurement_audit_logs
  FOR EACH ROW EXECUTE FUNCTION procurement_block_mutation();

-- Attachments are stored in the database (<= 5 MB): the hosting disk is ephemeral. Existing rows keep file_path.
ALTER TABLE attachments ADD COLUMN content BYTEA;
ALTER TABLE attachments ADD CONSTRAINT attachments_size_check CHECK (content IS NULL OR octet_length(content) <= 5242880);

-- =====================================================================
-- PROCUREMENT MANAGEMENT - phase 2 (see migrations/027_procurement_phase2_sourcing.sql)
-- =====================================================================
ALTER TABLE suppliers ADD COLUMN payment_terms_days INT NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0);
ALTER TABLE suppliers ADD COLUMN tax_no VARCHAR(40);

-- One request-for-quotation per supplier per requisition.
CREATE TABLE supplier_quotations (
    id                 SERIAL PRIMARY KEY,
    quotation_number   VARCHAR(20) UNIQUE NOT NULL,
    requisition_id     INT NOT NULL REFERENCES purchase_requisitions(id),
    supplier_id        INT NOT NULL REFERENCES suppliers(id),
    status             VARCHAR(12) NOT NULL DEFAULT 'requested'
                         CHECK (status IN ('requested','received','declined','selected','rejected')),
    requested_by       INT NOT NULL REFERENCES users(id),
    requested_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    received_at        TIMESTAMPTZ,
    valid_until        DATE,
    delivery_days      INT CHECK (delivery_days IS NULL OR delivery_days >= 0),
    payment_terms_days INT CHECK (payment_terms_days IS NULL OR payment_terms_days >= 0),
    quality_rating     INT CHECK (quality_rating IS NULL OR quality_rating BETWEEN 1 AND 5),
    is_complete        BOOLEAN NOT NULL DEFAULT false,        -- prices every requisition line
    total_amount       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    notes              TEXT,
    UNIQUE (requisition_id, supplier_id)
);
CREATE INDEX idx_sq_requisition ON supplier_quotations(requisition_id);
CREATE INDEX idx_sq_supplier ON supplier_quotations(supplier_id);

CREATE TABLE supplier_quotation_lines (
    id                  SERIAL PRIMARY KEY,
    quotation_id        INT NOT NULL REFERENCES supplier_quotations(id) ON DELETE CASCADE,
    requisition_line_id INT NOT NULL REFERENCES purchase_requisition_lines(id),
    unit_price          NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    line_total          NUMERIC(14,2) NOT NULL CHECK (line_total >= 0),
    UNIQUE (quotation_id, requisition_line_id)
);
CREATE INDEX idx_sql_quotation ON supplier_quotation_lines(quotation_id);

-- The chosen supplier and WHY (mandatory unless it is the clear lowest complete quotation among 2+).
ALTER TABLE purchase_requisitions ADD COLUMN selected_quotation_id INT REFERENCES supplier_quotations(id);
ALTER TABLE purchase_requisitions ADD COLUMN selection_justification TEXT;
ALTER TABLE purchase_requisitions ADD COLUMN selected_by INT REFERENCES users(id);
ALTER TABLE purchase_requisitions ADD COLUMN selected_at TIMESTAMPTZ;

-- Purchase orders raised from a requisition carry the link, the quotation and the Operation Manager authorization.
ALTER TABLE purchase_orders ADD COLUMN requisition_id INT REFERENCES purchase_requisitions(id);
ALTER TABLE purchase_orders ADD COLUMN quotation_id INT REFERENCES supplier_quotations(id);
ALTER TABLE purchase_orders ADD COLUMN department_id INT REFERENCES departments(id);
ALTER TABLE purchase_orders ADD COLUMN payment_terms_days INT CHECK (payment_terms_days IS NULL OR payment_terms_days >= 0);
ALTER TABLE purchase_orders ADD COLUMN authorized_by INT REFERENCES users(id);
ALTER TABLE purchase_orders ADD COLUMN authorized_at TIMESTAMPTZ;
CREATE INDEX idx_po_requisition ON purchase_orders(requisition_id);
-- A requisition can only have ONE live purchase order at a time (concurrency-safe).
CREATE UNIQUE INDEX idx_po_one_live_per_requisition ON purchase_orders(requisition_id)
  WHERE requisition_id IS NOT NULL AND status NOT IN ('cancelled','reversed');

ALTER TABLE purchase_items ADD COLUMN requisition_line_id INT REFERENCES purchase_requisition_lines(id);

ALTER TABLE purchase_orders DROP CONSTRAINT purchase_orders_status_check;
ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_status_check
  CHECK (status IN ('draft','pending_authorization','authorized','sent','partially_received','received','invoiced','paid','closed','cancelled','reversed'));

ALTER TABLE procurement_approvals DROP CONSTRAINT procurement_approvals_step_check;
ALTER TABLE procurement_approvals ADD CONSTRAINT procurement_approvals_step_check
  CHECK (step IN ('submission','dept_review','ops_approval','assignment','supplier_selection','po_submission','po_authorization','invoice_approval','payment_approval'));

-- 028: widen purchase_orders.status for pending_authorization
ALTER TABLE purchase_orders ALTER COLUMN status TYPE VARCHAR(30);

-- 029: Procurement Phase 3 (receiving + issuing)
ALTER TABLE goods_receipts ADD COLUMN grn_number VARCHAR(20) UNIQUE;
ALTER TABLE goods_receipts ADD COLUMN delivery_note_no VARCHAR(60);

ALTER TABLE goods_receipt_items DROP CONSTRAINT goods_receipt_items_condition_check;
ALTER TABLE goods_receipt_items ADD CONSTRAINT goods_receipt_items_condition_check CHECK (condition IN ('good','damaged','rejected'));
ALTER TABLE goods_receipt_items ADD COLUMN notes TEXT;

-- quantity_received = physically delivered; quantity_accepted = good units that entered stock (drives PO fulfilment and the AP credit).
ALTER TABLE purchase_items ADD COLUMN quantity_accepted NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (quantity_accepted >= 0);
ALTER TABLE purchase_items ADD COLUMN quantity_rejected NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (quantity_rejected >= 0);
UPDATE purchase_items pi SET
  quantity_accepted = COALESCE((SELECT SUM(g.quantity_received) FROM goods_receipt_items g WHERE g.purchase_item_id = pi.id AND g.condition = 'good'), 0),
  quantity_rejected = COALESCE((SELECT SUM(g.quantity_received) FROM goods_receipt_items g WHERE g.purchase_item_id = pi.id AND g.condition <> 'good'), 0);

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_reference_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_reference_type_check
  CHECK (reference_type IN ('purchase','production','sales','maintenance','transfer','adjustment','tanker_load','issue'));

-- Controlled stock reconciliation (migration 031).
CREATE TABLE IF NOT EXISTS inventory_stock_counts (
  id SERIAL PRIMARY KEY,
  count_number VARCHAR(30) UNIQUE,
  product_id INT NOT NULL REFERENCES products(id),
  warehouse_id INT NOT NULL REFERENCES warehouses(id),
  system_quantity NUMERIC(14,3) NOT NULL CHECK (system_quantity >= 0),
  counted_quantity NUMERIC(14,3) NOT NULL CHECK (counted_quantity >= 0),
  variance NUMERIC(14,3) NOT NULL,
  reason VARCHAR(200) NOT NULL,
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  counted_by INT NOT NULL REFERENCES users(id),
  decided_by INT REFERENCES users(id),
  decision_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  CHECK (variance = counted_quantity - system_quantity)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_stock_counts_one_pending ON inventory_stock_counts(product_id, warehouse_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS idx_inventory_stock_counts_created ON inventory_stock_counts(created_at DESC);

-- Production output approval (migration 032). Historical rows are not replayed.
ALTER TABLE production_batches
  ADD COLUMN output_approval_status VARCHAR(20) NOT NULL DEFAULT 'legacy'
    CHECK (output_approval_status IN ('legacy','not_required','pending','approved','rejected')),
  ADD COLUMN output_approved_by INT REFERENCES users(id),
  ADD COLUMN output_approved_at TIMESTAMPTZ,
  ADD COLUMN output_decision_reason TEXT,
  ADD COLUMN completed_by INT REFERENCES users(id),
  ADD COLUMN variance_notes TEXT;
CREATE INDEX idx_production_batches_output_approval ON production_batches(output_approval_status, end_time DESC);

-- Materials issued from a warehouse to the requesting department; the department must confirm what it actually got.
CREATE TABLE material_issues (
    id              SERIAL PRIMARY KEY,
    issue_number    VARCHAR(20) UNIQUE NOT NULL,
    requisition_id  INT NOT NULL REFERENCES purchase_requisitions(id),
    department_id   INT NOT NULL REFERENCES departments(id),
    warehouse_id    INT NOT NULL REFERENCES warehouses(id),
    status          VARCHAR(12) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','confirmed','disputed')),
    issued_by       INT NOT NULL REFERENCES users(id),
    issued_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    confirmed_by    INT REFERENCES users(id),
    confirmed_at    TIMESTAMPTZ,
    confirm_notes   TEXT,
    notes           TEXT
);
CREATE INDEX idx_issue_requisition ON material_issues(requisition_id);

CREATE TABLE material_issue_items (
    id                  SERIAL PRIMARY KEY,
    issue_id            INT NOT NULL REFERENCES material_issues(id) ON DELETE CASCADE,
    requisition_line_id INT NOT NULL REFERENCES purchase_requisition_lines(id),
    product_id          INT NOT NULL REFERENCES products(id),
    quantity            NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
    unit_cost           NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0)
);
CREATE INDEX idx_issue_items_line ON material_issue_items(requisition_line_id);

ALTER TABLE procurement_approvals DROP CONSTRAINT procurement_approvals_entity_type_check;
ALTER TABLE procurement_approvals ADD CONSTRAINT procurement_approvals_entity_type_check
  CHECK (entity_type IN ('requisition','purchase_order','supplier_invoice','supplier_payment','material_issue'));
ALTER TABLE procurement_approvals DROP CONSTRAINT procurement_approvals_step_check;
ALTER TABLE procurement_approvals ADD CONSTRAINT procurement_approvals_step_check
  CHECK (step IN ('submission','dept_review','ops_approval','assignment','supplier_selection','po_submission','po_authorization','invoice_approval','payment_approval','issue_confirmation'));
ALTER TABLE procurement_approvals DROP CONSTRAINT procurement_approvals_decision_check;
ALTER TABLE procurement_approvals ADD CONSTRAINT procurement_approvals_decision_check
  CHECK (decision IN ('submitted','approved','rejected','revision_requested','assigned','authorized','cancelled','confirmed','disputed'));

-- 030: Procurement Phase 5 — supplier invoice register, 3-way match and vouchers.
CREATE TABLE supplier_invoices (
    id                  SERIAL PRIMARY KEY,
    internal_number     VARCHAR(24) NOT NULL UNIQUE,
    supplier_id         INT NOT NULL REFERENCES suppliers(id),
    purchase_order_id   INT NOT NULL REFERENCES purchase_orders(id),
    supplier_invoice_no VARCHAR(80) NOT NULL,
    invoice_date        DATE NOT NULL,
    due_date            DATE,
    subtotal            NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0),
    total_amount        NUMERIC(14,2) NOT NULL CHECK (total_amount >= 0),
    status              VARCHAR(16) NOT NULL DEFAULT 'registered'
                          CHECK (status IN ('registered','matched','mismatch','approved','partially_paid','paid','voided')),
    match_result        JSONB,
    notes               TEXT,
    void_reason         TEXT,
    registered_by       INT NOT NULL REFERENCES users(id),
    registered_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    matched_by          INT REFERENCES users(id),
    matched_at          TIMESTAMPTZ,
    approved_by         INT REFERENCES users(id),
    approved_at         TIMESTAMPTZ,
    UNIQUE (supplier_id, supplier_invoice_no)
);
CREATE INDEX idx_supplier_invoices_po ON supplier_invoices(purchase_order_id, status);
CREATE INDEX idx_supplier_invoices_supplier ON supplier_invoices(supplier_id, invoice_date DESC);

CREATE TABLE supplier_invoice_lines (
    id                  SERIAL PRIMARY KEY,
    supplier_invoice_id INT NOT NULL REFERENCES supplier_invoices(id) ON DELETE CASCADE,
    purchase_item_id    INT NOT NULL REFERENCES purchase_items(id),
    quantity            NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
    unit_price          NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    line_total          NUMERIC(14,2) NOT NULL CHECK (line_total >= 0),
    UNIQUE (supplier_invoice_id, purchase_item_id)
);

ALTER TABLE supplier_payments
    ADD COLUMN supplier_invoice_id INT REFERENCES supplier_invoices(id),
    ADD COLUMN voucher_number VARCHAR(24),
    ADD COLUMN status VARCHAR(12) NOT NULL DEFAULT 'legacy'
        CHECK (status IN ('legacy','pending','approved','rejected','voided')),
    ADD COLUMN approved_by INT REFERENCES users(id),
    ADD COLUMN approved_at TIMESTAMPTZ;
CREATE UNIQUE INDEX uq_supplier_payment_voucher
    ON supplier_payments(voucher_number) WHERE voucher_number IS NOT NULL;

-- 037: signed stock movement quantity
ALTER TABLE stock_movements ADD COLUMN signed_quantity NUMERIC(14,3);
UPDATE stock_movements SET signed_quantity = quantity WHERE signed_quantity IS NULL AND movement_type IN ('IN','TRANSFER_IN');
UPDATE stock_movements SET signed_quantity = -quantity WHERE signed_quantity IS NULL AND movement_type IN ('OUT','TRANSFER_OUT');
-- Legacy ADJUSTMENT rows (if any) stay NULL: their direction was never recorded.

-- 038: audit_logs append-only
CREATE OR REPLACE FUNCTION audit_logs_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();

-- 039_requisition_emergency_priority
ALTER TABLE purchase_requisitions DROP CONSTRAINT IF EXISTS purchase_requisitions_priority_check;
ALTER TABLE purchase_requisitions ADD CONSTRAINT purchase_requisitions_priority_check CHECK (priority IN ('low','normal','high','urgent','emergency'));

-- 040_users_password_changed_at
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;


-- 041_customers_business_line
-- Which retail business a customer belongs to, so the Sales Screen shows Ice customers under Ice and Bottled Water customers under
-- Bottled Water and the two are not mixed. NULL = not classified yet: such a customer is offered in BOTH departments until a Sales
-- Manager sets it. 'both' = buys both.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS business_line VARCHAR(20)
  CHECK (business_line IN ('ice', 'bottled_water', 'both'));

-- First classification, only where nothing is set yet: the word Baraf/Barf/Ice in the name, and what the customer already bought.
WITH bought AS (
  SELECT so.customer_id,
         bool_or(cat.name = 'Ice Products') AS ice,
         bool_or(cat.name = 'Bottled Water') AS bottled
  FROM sales_orders so
  JOIN sales_order_items soi ON soi.sales_order_id = so.id
  JOIN products p ON p.id = soi.product_id
  JOIN categories cat ON cat.id = p.category_id
  WHERE so.status NOT IN ('cancelled', 'reversed')
  GROUP BY so.customer_id
), decided AS (
  SELECT c.id,
         (COALESCE(b.ice, false) OR c.name ~* '\m(baraf|barf|ice)\M') AS is_ice,
         COALESCE(b.bottled, false) AS is_bottled
  FROM customers c LEFT JOIN bought b ON b.customer_id = c.id
  WHERE c.business_line IS NULL
)
UPDATE customers c
   SET business_line = CASE WHEN d.is_ice AND d.is_bottled THEN 'both' WHEN d.is_ice THEN 'ice' ELSE 'bottled_water' END
  FROM decided d
 WHERE c.id = d.id AND (d.is_ice OR d.is_bottled);


-- 042_customers_business_line_bulk_water
-- Bulk Water (tanks and drums, "haan") is a third business. Its customers must not be offered on the Ice / Bottled Water sales screens.
-- A drum customer is known by the drum number (HNO): a plain number. Tanker customers and anyone who bought Bulk Water are Bulk Water too.
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_business_line_check;
ALTER TABLE customers ADD CONSTRAINT customers_business_line_check
  CHECK (business_line IN ('ice', 'bottled_water', 'both', 'bulk_water'));

-- Only where nothing is set yet (the Ice / Bottled Water classification of migration 041 is kept).
UPDATE customers c
   SET business_line = 'bulk_water'
 WHERE c.business_line IS NULL
   AND ( c.type = 'tanker'
         OR regexp_replace(COALESCE(c.hno, ''), '[,\s]', '', 'g') ~ '^[0-9]+$'
         OR EXISTS (SELECT 1 FROM sales_orders so
                      JOIN sales_order_items soi ON soi.sales_order_id = so.id
                      JOIN products p ON p.id = soi.product_id
                      JOIN categories cat ON cat.id = p.category_id
                     WHERE so.customer_id = c.id AND cat.name = 'Bulk Water' AND so.status NOT IN ('cancelled', 'reversed')) );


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


-- 044_truck_crew_sales
-- The crew of a truck (the driver and the salesman riding with it) sell cartons of bottled water from the truck, as Cash or Credit, and
-- collect the credit later. A new role for the salesman, the salesman assigned to a truck, and the truck a sale was made from.
INSERT INTO roles (name, description)
SELECT 'Sales Rep', 'Rides on a truck: sells and collects from the truck stock; sees the Truck Sales screen only'
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Sales Rep');

ALTER TABLE trucks ADD COLUMN IF NOT EXISTS assigned_salesman_id INT REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_trucks_salesman ON trucks (assigned_salesman_id);

-- the truck a sale was made from (NULL for every other sale)
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS truck_id INT REFERENCES trucks(id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_truck ON sales_orders (truck_id) WHERE truck_id IS NOT NULL;

-- 055_production_material_wastage (first added as 044)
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


-- 048_users_team_lead
-- A Storekeeper can lead a team: the people of his team (other Storekeepers) have supervisor_id = him, and he works with their stores as well as his own.
-- One level only: a team lead has no supervisor himself. Additive and nullable.
ALTER TABLE users ADD COLUMN IF NOT EXISTS supervisor_id INT REFERENCES users(id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_supervisor_not_self') THEN
    ALTER TABLE users ADD CONSTRAINT users_supervisor_not_self CHECK (supervisor_id IS NULL OR supervisor_id <> id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_users_supervisor ON users (supervisor_id) WHERE supervisor_id IS NOT NULL;


-- 049_user_warehouses
-- A Storekeeper can be responsible for several stores. users.assigned_warehouse_id stays his main store; the other stores he works with are
-- rows here (user_id, warehouse_id). Additive.
CREATE TABLE IF NOT EXISTS user_warehouses (
  user_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  warehouse_id INT NOT NULL REFERENCES warehouses(id),
  PRIMARY KEY (user_id, warehouse_id)
);
CREATE INDEX IF NOT EXISTS idx_user_warehouses_wh ON user_warehouses (warehouse_id);

-- 050_opening_invoice (see migrations/050_opening_invoice.sql)
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS is_opening BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_orders_opening_customer ON sales_orders (customer_id) WHERE is_opening AND status NOT IN ('cancelled','reversed');

-- 051_opening_confirm (see migrations/051_opening_confirm.sql)
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS opening_confirmed_at TIMESTAMPTZ;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS opening_confirmed_by INT REFERENCES users(id);

-- 052_drop_carton_litres
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_carton_litres_positive;
ALTER TABLE products DROP COLUMN IF EXISTS carton_litres;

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

-- 054_payment_approval
-- A collection recorded from a truck (Driver / Sales Rep) does not reach Finance at once. It waits for the Sales Manager to confirm it, then for the
-- Cashier to check the money (cash in hand, a bank account, mobile money) and approve it; only that approval posts the accounting entry.
-- Additive. Every payment that exists already is 'approved' (it was posted when it was made).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS approval_status      VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS manager_confirmed_by INT REFERENCES users(id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS manager_confirmed_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cashier_approved_by  INT REFERENCES users(id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cashier_approved_at  TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS rejected_by          INT REFERENCES users(id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS rejected_at          TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reject_reason        TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_approval_status_check') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_approval_status_check CHECK (approval_status IN ('pending_manager', 'pending_cashier', 'approved', 'rejected'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_payments_waiting ON payments (approval_status) WHERE approval_status IN ('pending_manager', 'pending_cashier');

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
