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
