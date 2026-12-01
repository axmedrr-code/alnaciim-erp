-- 050_opening_invoice
-- An "opening balance" invoice carries what a customer already owed when this system started (imported from the old lists). It is a sales_order with no items,
-- flagged is_opening so the sales reports (revenue) leave it out while the customer's debt and statement include it. One per customer. Additive.
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS is_opening BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_orders_opening_customer ON sales_orders (customer_id) WHERE is_opening AND status NOT IN ('cancelled','reversed');
