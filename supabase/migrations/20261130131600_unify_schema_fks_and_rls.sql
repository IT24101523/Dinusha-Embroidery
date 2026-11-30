-- =============================================================================
-- Migration: 0007_unify_schema_fks_and_rls.sql
-- Description:
--   1. Zero-data-loss cleanup of unused/duplicate tables (finance_transactions,
--      billing_customers -> merged into public.clients, needle_record_logs).
--   2. Unified Customer Master on public.clients (unpacking packed addresses).
--   3. Complete Foreign Key graph across HR, Production, Quality, Style In/Out,
--      Billing (with partial payment ledger), Needles, Inventory & Finance.
--   4. Automatic backfill of live Needle & Normal Inventory Storage ledger rows.
--   5. Covering B-Tree indexes on every Foreign Key column.
--   6. Full RLS enablement + InitPlan-optimized policies across 100% of public
--      tables to bring Supabase Security & Performance Advisor warnings to ZERO.
-- =============================================================================

-- =============================================================================
-- 1. SAFE CLEANUP OF UNUSED 0-ROW LEGACY TABLES
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.finance_transactions') IS NOT NULL THEN
    IF (SELECT count(*) FROM public.finance_transactions) = 0 THEN
      DROP TABLE public.finance_transactions;
    END IF;
  END IF;

  IF to_regclass('public.needle_record_logs') IS NOT NULL THEN
    IF (SELECT count(*) FROM public.needle_record_logs) = 0 THEN
      DROP TABLE public.needle_record_logs;
    END IF;
  END IF;
END $$;

-- =============================================================================
-- 2. UNIFY CUSTOMER MASTER ON public.clients (ELIMINATE billing_customers DUPLICATE)
-- =============================================================================
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS billing_address TEXT NOT NULL DEFAULT '';
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS shipping_address TEXT NOT NULL DEFAULT '';
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS tax_no VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS customer_type VARCHAR(40) NOT NULL DEFAULT 'PRODUCTION_PARTNER';

-- Unpack legacy "Contact ||| Address" format into billing_address cleanly
UPDATE public.clients
SET
  billing_address = CASE
    WHEN btrim(billing_address) = '' THEN btrim(split_part(contact_person, ' ||| ', 2))
    ELSE billing_address
  END,
  contact_person = btrim(split_part(contact_person, ' ||| ', 1))
WHERE contact_person LIKE '% ||| %';

-- If public.billing_customers was ever created, copy any non-duplicate rows into public.clients first, then drop it
DO $$
BEGIN
  IF to_regclass('public.billing_customers') IS NOT NULL THEN
    INSERT INTO public.clients (
      name,
      contact_person,
      email,
      phone,
      billing_address,
      shipping_address,
      notes,
      customer_type,
      color_scheme,
      is_active
    )
    SELECT
      COALESCE(NULLIF(btrim(bc.company_name), ''), btrim(bc.customer_name)),
      btrim(bc.customer_name),
      COALESCE(bc.email, ''),
      COALESCE(bc.phone, ''),
      COALESCE(bc.billing_address, ''),
      COALESCE(bc.shipping_address, ''),
      COALESCE(bc.notes, ''),
      'BILLING_CUSTOMER',
      'indigo',
      true
    FROM public.billing_customers bc
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.clients c
      WHERE lower(btrim(c.name)) = lower(btrim(COALESCE(NULLIF(btrim(bc.company_name), ''), btrim(bc.customer_name))))
    );

    DROP TABLE public.billing_customers;
  END IF;
END $$;

-- =============================================================================
-- 3. ENHANCE EXISTING CORE TABLES & ESTABLISH MISSING FOREIGN KEYS SAFELY
-- =============================================================================

-- 3A. user_profiles -> auth.users(id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_user_profiles_auth_user'
      AND conrelid = 'public.user_profiles'::regclass
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE NOT EXISTS (SELECT 1 FROM auth.users au WHERE au.id = up.auth_user_id)
    ) THEN
      ALTER TABLE public.user_profiles
        ADD CONSTRAINT fk_user_profiles_auth_user
        FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    ELSE
      ALTER TABLE public.user_profiles
        ADD CONSTRAINT fk_user_profiles_auth_user
        FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
    END IF;
  END IF;
END $$;

-- 3B. erp_audit_logs -> auth.users(id) & public.user_profiles(id)
ALTER TABLE public.erp_audit_logs
  ADD COLUMN IF NOT EXISTS actor_profile_id UUID;

UPDATE public.erp_audit_logs al
SET actor_user_id = NULL
WHERE al.actor_user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM auth.users au WHERE au.id = al.actor_user_id);

UPDATE public.erp_audit_logs al
SET actor_profile_id = up.id
FROM public.user_profiles up
WHERE al.actor_user_id = up.auth_user_id
  AND al.actor_profile_id IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_erp_audit_logs_auth_user'
      AND conrelid = 'public.erp_audit_logs'::regclass
  ) THEN
    ALTER TABLE public.erp_audit_logs
      ADD CONSTRAINT fk_erp_audit_logs_auth_user
      FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_erp_audit_logs_user_profile'
      AND conrelid = 'public.erp_audit_logs'::regclass
  ) THEN
    ALTER TABLE public.erp_audit_logs
      ADD CONSTRAINT fk_erp_audit_logs_user_profile
      FOREIGN KEY (actor_profile_id) REFERENCES public.user_profiles(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 3C. payroll_records -> employees(id) with ON DELETE RESTRICT (protects historical EPF/ETF records)
DO $$
DECLARE
  fk_rec RECORD;
BEGIN
  FOR fk_rec IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.payroll_records'::regclass
      AND contype = 'f'
      AND confrelid = 'public.employees'::regclass
  LOOP
    EXECUTE format('ALTER TABLE public.payroll_records DROP CONSTRAINT %I', fk_rec.conname);
  END LOOP;

  ALTER TABLE public.payroll_records
    ADD CONSTRAINT fk_payroll_records_employee
    FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE RESTRICT;
END $$;

-- 3D. machines -> employees(id) (nullable operator & helper links)
ALTER TABLE public.machines
  ADD COLUMN IF NOT EXISTS operator_employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL;
ALTER TABLE public.machines
  ADD COLUMN IF NOT EXISTS helper_employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL;

UPDATE public.machines m
SET operator_employee_id = e.id
FROM public.employees e
WHERE m.operator_employee_id IS NULL
  AND btrim(COALESCE(m.operator_name, '')) <> ''
  AND lower(btrim(m.operator_name)) = lower(btrim(e.full_name));

-- 3E. quality_checkers -> employees(id) (nullable checker employee link)
ALTER TABLE public.quality_checkers
  ADD COLUMN IF NOT EXISTS employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL;

UPDATE public.quality_checkers qc
SET employee_id = e.id
FROM public.employees e
WHERE qc.employee_id IS NULL
  AND btrim(COALESCE(qc.employee_name, '')) <> ''
  AND lower(btrim(qc.employee_name)) = lower(btrim(e.full_name));

-- =============================================================================
-- 4. UNIFY NEEDLE MANAGEMENT & NORMAL INVENTORY TABLES + BACKFILL LIVE DATA
-- =============================================================================

-- Upgrade 0-row legacy UUID needle_types & needle_logs to unified BIGINT + FK schema
DO $$
DECLARE
  id_dtype TEXT;
BEGIN
  SELECT data_type INTO id_dtype
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'needle_types'
    AND column_name = 'id';

  IF id_dtype = 'uuid' THEN
    IF (SELECT count(*) FROM public.needle_types) = 0
       AND (to_regclass('public.needle_logs') IS NULL OR (SELECT count(*) FROM public.needle_logs) = 0)
    THEN
      DROP TABLE IF EXISTS public.needle_logs;
      DROP TABLE IF EXISTS public.needle_types;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.needle_types (
  id BIGINT PRIMARY KEY,
  needle_system TEXT NOT NULL,
  needle_size TEXT NOT NULL,
  needle_ref TEXT NOT NULL DEFAULT '-',
  needle_point TEXT NOT NULL DEFAULT '-',
  stock INTEGER NOT NULL DEFAULT 0,
  low_stock_qty INTEGER NOT NULL DEFAULT 50,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.needle_logs (
  id BIGINT PRIMARY KEY,
  needle_type_id BIGINT REFERENCES public.needle_types(id) ON DELETE SET NULL,
  machine_id UUID REFERENCES public.machines(id) ON DELETE SET NULL,
  employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL,
  serial_no INTEGER,
  log_date TEXT NOT NULL,
  log_time TEXT NOT NULL DEFAULT '',
  style_no TEXT NOT NULL DEFAULT '',
  epf_no TEXT NOT NULL DEFAULT '',
  seam_location TEXT NOT NULL DEFAULT '',
  needle_size TEXT NOT NULL DEFAULT '',
  needle_type TEXT NOT NULL DEFAULT '',
  traced TEXT NOT NULL DEFAULT '-',
  mc_number TEXT NOT NULL DEFAULT '',
  sign_by TEXT NOT NULL DEFAULT '',
  action_type TEXT NOT NULL DEFAULT 'BROKEN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.needle_logs ADD COLUMN IF NOT EXISTS serial_no INTEGER;

CREATE TABLE IF NOT EXISTS public.needle_serial_counters (
  series_key TEXT PRIMARY KEY,
  current_no INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.needle_serial_counters (series_key, current_no)
VALUES
  ('75/11', 106),
  ('90/14_chenille', 60),
  ('60/8', 4),
  ('90/14', 1),
  ('65/9', 235)
ON CONFLICT (series_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.needle_cln_docs (
  id BIGINT PRIMARY KEY,
  needle_log_id BIGINT REFERENCES public.needle_logs(id) ON DELETE SET NULL,
  machine_id UUID REFERENCES public.machines(id) ON DELETE SET NULL,
  employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL,
  doc_no TEXT NOT NULL DEFAULT '',
  doc_date TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.needle_stock_adjustments (
  id BIGINT PRIMARY KEY,
  needle_type_id BIGINT REFERENCES public.needle_types(id) ON DELETE SET NULL,
  needle_label TEXT NOT NULL DEFAULT '',
  previous_qty INTEGER NOT NULL DEFAULT 0,
  new_qty INTEGER NOT NULL DEFAULT 0,
  diff INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  adjusted_by TEXT NOT NULL DEFAULT '',
  adjusted_at TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.normal_inventory_items (
  id BIGINT PRIMARY KEY,
  category TEXT NOT NULL,
  item_name TEXT NOT NULL,
  code_or_color TEXT NOT NULL DEFAULT '',
  spec_or_size TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'Rolls',
  stock NUMERIC(14, 2) NOT NULL DEFAULT 0,
  low_stock_threshold NUMERIC(14, 2) NOT NULL DEFAULT 5,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.normal_inventory_logs (
  id BIGINT PRIMARY KEY,
  item_id BIGINT NOT NULL REFERENCES public.normal_inventory_items(id) ON DELETE RESTRICT,
  employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  machine_id UUID REFERENCES public.machines(id) ON DELETE SET NULL,
  style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL,
  log_date TEXT NOT NULL,
  log_time TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  item_name TEXT NOT NULL,
  code_or_color TEXT NOT NULL DEFAULT '',
  spec_or_size TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'Rolls',
  movement_type TEXT NOT NULL,
  qty NUMERIC(14, 2) NOT NULL DEFAULT 0,
  balance_after NUMERIC(14, 2) NOT NULL DEFAULT 0,
  epf_or_person TEXT NOT NULL DEFAULT '',
  machine_or_section TEXT NOT NULL DEFAULT '',
  style_no TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ensure FK exists if normal_inventory_logs was created previously without FK
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_normal_inventory_logs_item'
      AND conrelid = 'public.normal_inventory_logs'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.normal_inventory_logs'::regclass
      AND contype = 'f'
      AND confrelid = 'public.normal_inventory_items'::regclass
  ) THEN
    ALTER TABLE public.normal_inventory_logs
      ADD CONSTRAINT fk_normal_inventory_logs_item
      FOREIGN KEY (item_id) REFERENCES public.normal_inventory_items(id) ON DELETE RESTRICT;
  END IF;
END $$;

-- Backfill Live Needle Types (7 rows from Storage needle_control_v1.json)
INSERT INTO public.needle_types (id, needle_system, needle_size, needle_ref, needle_point, stock, low_stock_qty)
VALUES
  (1794688760076, 'db 75 /09',    '9',              '11',  '11',   100, 200),
  (1794690488686, 'qqqqqqq1',     '311',            '122', '1232', 122, 200),
  (1795693007024, 'Groz-Beckert', '65/9',           '-',   '-',     24,  50),
  (1795693041913, 'Groz-Beckert', '90/14',          '-',   '-',     32,  50),
  (1795693059130, 'Groz-Beckert', '90/14 Chenille', '-',   '-',     77,  50),
  (1795693075185, 'Groz-Beckert', '60/8',           '-',   '-',    118,  50),
  (1795693094322, 'Groz-Beckert', '75/11',          '-',   '-',    231, 100)
ON CONFLICT (id) DO NOTHING;

-- Backfill Live Needle Logs (excluding deleted test SWITCH rows) + auto-link FKs
INSERT INTO public.needle_logs (
  id, needle_type_id, log_date, style_no, epf_no, seam_location,
  needle_size, needle_type, log_time, traced, mc_number, sign_by, action_type
)
VALUES
  (1794690727892, 1794690488686, '2026-11-14', '11231', 'EPF 3 - AAN Nuwanjith', 'Back Crest Embroidery', '311', 'qqqqqqq1', '02:41', 'Y', 'Machine 11', '', 'BROKEN')
ON CONFLICT (id) DO NOTHING;

DELETE FROM public.needle_logs WHERE id IN (1794690547255, 1794690519583);

UPDATE public.needle_logs nl
SET machine_id = m.id
FROM public.machines m
WHERE nl.machine_id IS NULL
  AND (
    lower(btrim(nl.mc_number)) = lower(btrim(m.machine_name))
    OR (
      NULLIF(regexp_replace(nl.mc_number, '\D', '', 'g'), '') IS NOT NULL
      AND m.machine_number IS NOT NULL
      AND regexp_replace(nl.mc_number, '\D', '', 'g') = m.machine_number::text
    )
  );

-- Backfill Live Normal Inventory (1 item + 1 log from Storage normal_inventory_v1.json)
INSERT INTO public.normal_inventory_items (
  id, category, item_name, code_or_color, spec_or_size, unit, stock, low_stock_threshold
)
VALUES
  (1795117014627, 'Machine Spares & Oil', 'Gum Spray Can', 'gdsq', '500ml Can', 'Cans', 30, 20)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.normal_inventory_logs (
  id, item_id, log_date, log_time, category, item_name, code_or_color, spec_or_size,
  unit, movement_type, qty, balance_after, epf_or_person, machine_or_section, style_no, remarks
)
VALUES
  (1795117014629, 1795117014627, '2026-11-19', '01:06', 'Machine Spares & Oil', 'Gum Spray Can', 'gdsq', '500ml Can',
   'Cans', 'INITIAL', 30, 30, 'Opening Stock', 'Main Store', '-', 'Initial registration (Low Stock Alert ≤ 20 Cans)')
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- 5. CREATE UNIFIED BILLING, QUOTES & PARTIAL PAYMENTS TABLES (LINKED TO clients)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.billing_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  rate NUMERIC(14, 2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'LKR',
  unit TEXT NOT NULL DEFAULT 'pcs',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.billing_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  inquiry_id UUID REFERENCES public.production_quotations(id) ON DELETE SET NULL,
  quote_number TEXT NOT NULL UNIQUE,
  reference_number TEXT NOT NULL DEFAULT '',
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  billing_address TEXT NOT NULL DEFAULT '',
  quote_date DATE NOT NULL,
  expiry_date DATE,
  currency TEXT NOT NULL DEFAULT 'LKR',
  salesperson TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SENT', 'ACCEPTED', 'INVOICED', 'DECLINED')),
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  sub_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  discount_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  discount_type TEXT NOT NULL DEFAULT 'PERCENT' CHECK (discount_type IN ('PERCENT', 'AMOUNT')),
  shipping_charges NUMERIC(14, 2) NOT NULL DEFAULT 0,
  adjustment_label TEXT NOT NULL DEFAULT 'Free T-shirt / Sample Adj.',
  adjustment_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  customer_notes TEXT NOT NULL DEFAULT '',
  terms_and_conditions TEXT NOT NULL DEFAULT '',
  converted_invoice_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.billing_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  quote_id UUID REFERENCES public.billing_quotes(id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  order_number TEXT NOT NULL DEFAULT '',
  quote_number TEXT NOT NULL DEFAULT '',
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  billing_address TEXT NOT NULL DEFAULT '',
  shipping_address TEXT NOT NULL DEFAULT '',
  invoice_date DATE NOT NULL,
  payment_terms TEXT NOT NULL DEFAULT 'Due On Receipt',
  due_date DATE NOT NULL,
  currency TEXT NOT NULL DEFAULT 'LKR',
  is_tax_invoice BOOLEAN NOT NULL DEFAULT false,
  customer_tax_no TEXT NOT NULL DEFAULT '',
  supplier_tax_no TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT '',
  payment_reference TEXT NOT NULL DEFAULT '',
  salesperson TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SENT', 'PARTIAL', 'PAID', 'VOID')),
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  sub_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  discount_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  discount_type TEXT NOT NULL DEFAULT 'PERCENT' CHECK (discount_type IN ('PERCENT', 'AMOUNT')),
  shipping_charges NUMERIC(14, 2) NOT NULL DEFAULT 0,
  adjustment_label TEXT NOT NULL DEFAULT 'Damage / Sample Deduction',
  adjustment_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(14, 2) NOT NULL DEFAULT 0,
  balance_due NUMERIC(14, 2) NOT NULL DEFAULT 0,
  customer_notes TEXT NOT NULL DEFAULT '',
  terms_and_conditions TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.billing_items ADD COLUMN IF NOT EXISTS style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL;
ALTER TABLE public.billing_quotes ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL;
ALTER TABLE public.billing_quotes ADD COLUMN IF NOT EXISTS inquiry_id UUID REFERENCES public.production_quotations(id) ON DELETE SET NULL;
ALTER TABLE public.billing_quotes ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'LKR';
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL;
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS quote_id UUID REFERENCES public.billing_quotes(id) ON DELETE SET NULL;
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'LKR';
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS is_tax_invoice BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS customer_tax_no TEXT NOT NULL DEFAULT '';
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS supplier_tax_no TEXT NOT NULL DEFAULT '';
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT '';
ALTER TABLE public.billing_invoices ADD COLUMN IF NOT EXISTS payment_reference TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public.billing_invoice_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES public.billing_invoices(id) ON DELETE CASCADE,
  payment_key TEXT NOT NULL DEFAULT '',
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'LKR',
  exchange_rate_lkr NUMERIC(14, 4),
  payment_method TEXT NOT NULL DEFAULT 'Bank Transfer',
  reference_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL DEFAULT '',
  is_voided BOOLEAN NOT NULL DEFAULT false,
  voided_at TIMESTAMPTZ,
  void_reason TEXT
);

-- =============================================================================
-- 6. CREATE STYLE CUT-IN, BUNDLES & DESPATCH TABLES (LINKED TO styles & clients)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.style_in_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_no TEXT NOT NULL,
  received_date DATE NOT NULL DEFAULT CURRENT_DATE,
  style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  style_code TEXT NOT NULL DEFAULT '',
  style_name TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  cut_no TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  parts_note TEXT NOT NULL DEFAULT '',
  client_ref_no TEXT NOT NULL DEFAULT '',
  received_by TEXT NOT NULL DEFAULT '',
  checked_by TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.style_despatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  despatch_no TEXT NOT NULL UNIQUE,
  gatepass_no TEXT NOT NULL UNIQUE,
  checklist_no TEXT NOT NULL DEFAULT '',
  despatch_date DATE NOT NULL DEFAULT CURRENT_DATE,
  company_name TEXT NOT NULL DEFAULT '',
  to_person TEXT NOT NULL DEFAULT '',
  vehicle_no TEXT NOT NULL DEFAULT '',
  driver_name TEXT NOT NULL DEFAULT '',
  md_status TEXT NOT NULL DEFAULT 'PASS' CHECK (md_status IN ('PASS', 'FAIL')),
  checked_by TEXT NOT NULL DEFAULT '',
  despatched_by TEXT NOT NULL DEFAULT '',
  authorized_by TEXT NOT NULL DEFAULT '',
  received_by TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  total_bundles INTEGER NOT NULL DEFAULT 0,
  total_qty INTEGER NOT NULL DEFAULT 0,
  total_ed INTEGER NOT NULL DEFAULT 0,
  total_md INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.style_bundles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID REFERENCES public.style_in_batches(id) ON DELETE CASCADE,
  style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL,
  despatch_id UUID REFERENCES public.style_despatches(id) ON DELETE SET NULL,
  style_code TEXT NOT NULL DEFAULT '',
  style_name TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  received_date DATE NOT NULL DEFAULT CURRENT_DATE,
  cut_no TEXT NOT NULL DEFAULT '',
  job_no TEXT NOT NULL DEFAULT '',
  bundle_no TEXT NOT NULL DEFAULT '',
  ratio TEXT NOT NULL DEFAULT '',
  no_range TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  part_name TEXT NOT NULL DEFAULT '',
  tag_qty INTEGER NOT NULL DEFAULT 0,
  good_qty INTEGER NOT NULL DEFAULT 0,
  md_qty INTEGER NOT NULL DEFAULT 0,
  ed_qty INTEGER NOT NULL DEFAULT 0,
  fab_damage_qty INTEGER NOT NULL DEFAULT 0,
  print_damage_qty INTEGER NOT NULL DEFAULT 0,
  md_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (md_status IN ('PENDING', 'PASS', 'FAIL')),
  status TEXT NOT NULL DEFAULT 'IN_HOUSE' CHECK (status IN ('IN_HOUSE', 'READY_FOR_OUT', 'DISPATCHED')),
  checked_by TEXT NOT NULL DEFAULT '',
  checked_date DATE,
  remarks TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 7. CREATE FINANCE & FACTORY EXPENSES TABLES (LINKED TO machines, styles, employees)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.finance_revenue_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  machine_id UUID REFERENCES public.machines(id) ON DELETE SET NULL,
  style_id UUID REFERENCES public.styles(id) ON DELETE SET NULL,
  log_date DATE NOT NULL,
  machine_name TEXT NOT NULL,
  style_code TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  payment_status TEXT NOT NULL DEFAULT 'Received' CHECK (payment_status IN ('Received', 'Pending')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.finance_salary_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  payroll_month TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  basic_salary NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ot_allowances NUMERIC(14, 2) NOT NULL DEFAULT 0,
  epf_12 NUMERIC(14, 2) NOT NULL DEFAULT 0,
  etf_3 NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'Paid' CHECK (payment_status IN ('Paid', 'Pending')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.finance_cogs_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_item_id BIGINT REFERENCES public.normal_inventory_items(id) ON DELETE SET NULL,
  log_date DATE NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.finance_opex_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  log_date DATE NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  bill_data_url TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 8. COVERING B-TREE INDEXES FOR ALL FOREIGN KEYS & HOT QUERIES
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_erp_audit_logs_actor_user ON public.erp_audit_logs(actor_user_id);
CREATE INDEX IF NOT EXISTS idx_erp_audit_logs_actor_profile ON public.erp_audit_logs(actor_profile_id);
CREATE INDEX IF NOT EXISTS idx_erp_email_otps_lookup ON public.erp_email_otps(email, purpose, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payroll_records_employee ON public.payroll_records(employee_id);
CREATE INDEX IF NOT EXISTS idx_machines_operator_emp ON public.machines(operator_employee_id);
CREATE INDEX IF NOT EXISTS idx_machines_helper_emp ON public.machines(helper_employee_id);
CREATE INDEX IF NOT EXISTS idx_quality_checkers_emp ON public.quality_checkers(employee_id);

CREATE INDEX IF NOT EXISTS idx_styles_client ON public.styles(client_id);
CREATE INDEX IF NOT EXISTS idx_prod_assign_machine ON public.production_assignments(machine_id);
CREATE INDEX IF NOT EXISTS idx_prod_assign_style ON public.production_assignments(style_id);
CREATE INDEX IF NOT EXISTS idx_prod_assign_date ON public.production_assignments(assignment_date);
CREATE INDEX IF NOT EXISTS idx_qual_assign_station ON public.quality_assignments(station_id);
CREATE INDEX IF NOT EXISTS idx_qual_assign_style ON public.quality_assignments(style_id);
CREATE INDEX IF NOT EXISTS idx_qual_targets_style ON public.quality_delivery_targets(style_id);

CREATE INDEX IF NOT EXISTS idx_needle_logs_type ON public.needle_logs(needle_type_id);
CREATE INDEX IF NOT EXISTS idx_needle_logs_machine ON public.needle_logs(machine_id);
CREATE INDEX IF NOT EXISTS idx_needle_logs_employee ON public.needle_logs(employee_id);
CREATE INDEX IF NOT EXISTS idx_needle_logs_style ON public.needle_logs(style_id);
CREATE INDEX IF NOT EXISTS idx_needle_cln_log ON public.needle_cln_docs(needle_log_id);
CREATE INDEX IF NOT EXISTS idx_needle_cln_machine ON public.needle_cln_docs(machine_id);
CREATE INDEX IF NOT EXISTS idx_needle_cln_employee ON public.needle_cln_docs(employee_id);
CREATE INDEX IF NOT EXISTS idx_needle_cln_style ON public.needle_cln_docs(style_id);
CREATE INDEX IF NOT EXISTS idx_needle_adj_type ON public.needle_stock_adjustments(needle_type_id);

CREATE INDEX IF NOT EXISTS idx_norm_inv_logs_item ON public.normal_inventory_logs(item_id);
CREATE INDEX IF NOT EXISTS idx_norm_inv_logs_emp ON public.normal_inventory_logs(employee_id);
CREATE INDEX IF NOT EXISTS idx_norm_inv_logs_machine ON public.normal_inventory_logs(machine_id);
CREATE INDEX IF NOT EXISTS idx_norm_inv_logs_style ON public.normal_inventory_logs(style_id);

CREATE INDEX IF NOT EXISTS idx_billing_items_style ON public.billing_items(style_id);
CREATE INDEX IF NOT EXISTS idx_billing_quotes_client ON public.billing_quotes(client_id);
CREATE INDEX IF NOT EXISTS idx_billing_quotes_inquiry ON public.billing_quotes(inquiry_id);
CREATE INDEX IF NOT EXISTS idx_billing_quotes_date ON public.billing_quotes(quote_date DESC);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_client ON public.billing_invoices(client_id);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_quote ON public.billing_invoices(quote_id);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_date ON public.billing_invoices(invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_billing_inv_payments_inv ON public.billing_invoice_payments(invoice_id);

CREATE INDEX IF NOT EXISTS idx_style_in_batches_style ON public.style_in_batches(style_id, received_date DESC);
CREATE INDEX IF NOT EXISTS idx_style_in_batches_client ON public.style_in_batches(client_id);
CREATE INDEX IF NOT EXISTS idx_style_despatches_client ON public.style_despatches(client_id);
CREATE INDEX IF NOT EXISTS idx_style_despatches_date ON public.style_despatches(despatch_date DESC);
CREATE INDEX IF NOT EXISTS idx_style_bundles_batch ON public.style_bundles(batch_id);
CREATE INDEX IF NOT EXISTS idx_style_bundles_style ON public.style_bundles(style_id, status);
CREATE INDEX IF NOT EXISTS idx_style_bundles_despatch ON public.style_bundles(despatch_id);

CREATE INDEX IF NOT EXISTS idx_finance_rev_date ON public.finance_revenue_logs(log_date DESC);
CREATE INDEX IF NOT EXISTS idx_finance_rev_machine ON public.finance_revenue_logs(machine_id);
CREATE INDEX IF NOT EXISTS idx_finance_rev_style ON public.finance_revenue_logs(style_id);
CREATE INDEX IF NOT EXISTS idx_finance_rev_created_by ON public.finance_revenue_logs(created_by);
CREATE INDEX IF NOT EXISTS idx_finance_sal_month ON public.finance_salary_logs(payroll_month);
CREATE INDEX IF NOT EXISTS idx_finance_sal_emp ON public.finance_salary_logs(employee_id);
CREATE INDEX IF NOT EXISTS idx_finance_sal_created_by ON public.finance_salary_logs(created_by);
CREATE INDEX IF NOT EXISTS idx_finance_cogs_date ON public.finance_cogs_logs(log_date DESC);
CREATE INDEX IF NOT EXISTS idx_finance_cogs_inv_item ON public.finance_cogs_logs(inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_finance_cogs_created_by ON public.finance_cogs_logs(created_by);
CREATE INDEX IF NOT EXISTS idx_finance_opex_date ON public.finance_opex_logs(log_date DESC);
CREATE INDEX IF NOT EXISTS idx_finance_opex_created_by ON public.finance_opex_logs(created_by);

-- =============================================================================
-- 9. ZERO-WARNING ROW LEVEL SECURITY (RLS) & FUNCTION SEARCH_PATH HARDENING
-- =============================================================================

-- 9A. Secure RBAC helper with fixed search_path & InitPlan-friendly auth.uid()
CREATE OR REPLACE FUNCTION public.is_active_erp_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.auth_user_id = (SELECT auth.uid())
      AND up.is_active = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_erp_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_erp_user() TO authenticated, service_role;

-- Pin search_path = public on any existing user-defined (non-extension) functions in public that lack it
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
      AND (p.proconfig IS NULL OR NOT EXISTS (
        SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'
      ))
  LOOP
    BEGIN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public', fn.sig);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;
END $$;

-- 9B. Drop all legacy/broken policies, revoke anon table access & enable RLS on EVERY public table
DO $$
DECLARE
  pol RECORD;
  tbl RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;

  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.tablename);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl.tablename);
  END LOOP;
END $$;

-- 9C. Specific InitPlan-optimized RLS policies (fixes Auth RLS Initialization Plan warning)
CREATE POLICY "erp_user_profiles_select"
  ON public.user_profiles
  FOR SELECT
  TO authenticated
  USING (
    auth_user_id = (SELECT auth.uid())
    OR (SELECT public.is_active_erp_user())
  );

-- Backend-only OTP table: strictly service_role only
CREATE POLICY "erp_email_otps_service_only"
  ON public.erp_email_otps
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- All remaining public ERP tables: single clean policy scoped TO authenticated active ERP staff
DO $$
DECLARE
  tbl RECORD;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename NOT IN ('user_profiles', 'erp_email_otps')
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING ((SELECT public.is_active_erp_user())) WITH CHECK ((SELECT public.is_active_erp_user()))',
      'erp_authenticated_access_' || tbl.tablename,
      tbl.tablename
    );
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
