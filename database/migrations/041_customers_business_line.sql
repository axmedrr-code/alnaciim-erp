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
