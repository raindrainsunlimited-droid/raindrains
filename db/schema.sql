-- Schema for the employee time-off tool. Run this once against the real
-- database (Vercel Postgres or Neon) before setting DATABASE_URL, e.g.:
--   psql "$DATABASE_URL" -f db/schema.sql
-- Matches exactly what api/_lib/storage.js reads and writes. Column types
-- matter here: NUMERIC for hours (decimal-safe), DATE for calendar dates.

-- Needed for gen_random_uuid() below; must run first. Most managed
-- providers (Neon, Vercel Postgres) already have it enabled by default.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('employee', 'admin')),
  hire_date date NOT NULL,
  pto_balance_hours numeric(8, 2) NOT NULL DEFAULT 0,
  sick_balance_hours numeric(8, 2) NOT NULL DEFAULT 0,
  balances_as_of date NOT NULL,
  active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT true,
  session_version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id),
  type text NOT NULL CHECK (type IN ('pto', 'sick')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  hours_per_day numeric(4, 2) NOT NULL,
  total_hours numeric(6, 2) NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES employees(id)
);

CREATE INDEX IF NOT EXISTS requests_employee_id_idx ON requests(employee_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id bigserial PRIMARY KEY,
  username text NOT NULL,
  succeeded boolean NOT NULL,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_attempts_lookup_idx ON login_attempts(username, ip, created_at);
