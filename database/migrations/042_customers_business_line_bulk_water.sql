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
