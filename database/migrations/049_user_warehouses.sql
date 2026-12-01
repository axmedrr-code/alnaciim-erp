-- 049_user_warehouses
-- A Storekeeper can be responsible for several stores. users.assigned_warehouse_id stays his main store; the other stores he works with are
-- rows here (user_id, warehouse_id). Additive.
CREATE TABLE IF NOT EXISTS user_warehouses (
  user_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  warehouse_id INT NOT NULL REFERENCES warehouses(id),
  PRIMARY KEY (user_id, warehouse_id)
);
CREATE INDEX IF NOT EXISTS idx_user_warehouses_wh ON user_warehouses (warehouse_id);
