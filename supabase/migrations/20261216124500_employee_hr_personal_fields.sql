-- Add optional personal information fields needed to 100% auto-fill
-- Dinusha Embroidery HR Letters & Personal Info Form (EPF staff personal files)

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS marital_status VARCHAR(30),
  ADD COLUMN IF NOT EXISTS gn_division VARCHAR(150),
  ADD COLUMN IF NOT EXISTS educational_qualifications TEXT,
  ADD COLUMN IF NOT EXISTS other_details TEXT;
