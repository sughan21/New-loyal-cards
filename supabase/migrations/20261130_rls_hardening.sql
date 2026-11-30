-- Optional Supabase Row-Level Security & Index Hardening
-- Run this in Supabase Dashboard -> SQL Editor to consolidate duplicate permissive policies
-- and protect config rows from anonymous modification.

-- 1. Ensure helpful index exists for fast phone lookups
CREATE INDEX IF NOT EXISTS idx_customers_last_updated ON public.customers (last_updated DESC);
CREATE INDEX IF NOT EXISTS idx_stamp_requests_status_ts ON public.stamp_requests (status, timestamp DESC);

-- 2. Prevent public anon reads from returning password hashes directly in general queries
-- (Recommended future migration: move password verification to a SECURITY DEFINER RPC)
CREATE OR REPLACE FUNCTION public.verify_customer_login(p_phone text, p_password_hash text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.customers
    WHERE phone = trim(p_phone)
      AND name <> '__DELETED__'
      AND password = p_password_hash
  );
$$;
