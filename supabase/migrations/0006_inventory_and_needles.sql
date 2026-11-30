-- Needle Management & Normal Material Inventory Cloud Tables

create table if not exists public.normal_inventory_items (
  id bigint primary key,
  category text not null,
  item_name text not null,
  code_or_color text not null default '',
  spec_or_size text not null default '',
  unit text not null default 'Rolls',
  stock numeric(14, 2) not null default 0,
  low_stock_threshold numeric(14, 2) not null default 5,
  updated_at timestamptz not null default now()
);

create table if not exists public.normal_inventory_logs (
  id bigint primary key,
  log_date text not null,
  log_time text not null,
  item_id bigint not null,
  category text not null,
  item_name text not null,
  code_or_color text not null default '',
  spec_or_size text not null default '',
  unit text not null default 'Rolls',
  movement_type text not null,
  qty numeric(14, 2) not null default 0,
  balance_after numeric(14, 2) not null default 0,
  epf_or_person text not null default '',
  machine_or_section text not null default '',
  style_no text not null default '',
  remarks text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.needle_types (
  id bigint primary key,
  needle_system text not null,
  needle_size text not null,
  needle_ref text not null default '',
  needle_point text not null default '',
  stock integer not null default 0,
  low_stock_qty integer not null default 200,
  updated_at timestamptz not null default now()
);

create table if not exists public.needle_record_logs (
  id bigint primary key,
  log_date text not null,
  style_no text not null default '',
  epf_no text not null default '',
  seam_location text not null default '',
  needle_size text not null default '',
  needle_type text not null default '',
  log_time text not null default '',
  traced text not null default '-',
  mc_number text not null default '',
  sign_by text not null default '',
  action_type text not null default 'BROKEN',
  created_at timestamptz not null default now()
);
