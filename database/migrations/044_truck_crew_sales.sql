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
