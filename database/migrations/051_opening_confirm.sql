-- 051_opening_confirm
-- An imported opening-balance invoice (is_opening) waits (status 'pending') until the Sales Manager confirms the import; it is then 'delivered' and collectable by the Cashier.
-- It never posts to the ledger (Finance is not touched). Additive.
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS opening_confirmed_at TIMESTAMPTZ;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS opening_confirmed_by INT REFERENCES users(id);
