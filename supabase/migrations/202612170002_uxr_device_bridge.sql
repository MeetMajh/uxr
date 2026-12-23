-- UXR Device Bridge persistence foundation.
-- Base Device Bridge schema. Migration 202612170003 adds the durable runtime tables/RPCs
-- and wires the control plane to this schema when STORAGE_MODE=supabase.

alter table public.uxr_paired_devices
  add column if not exists device_credential_hash text,
  add column if not exists credential_rotated_at timestamptz,
  add column if not exists last_command_at timestamptz;

create unique index if not exists uxr_paired_devices_credential_hash_idx
  on public.uxr_paired_devices (device_credential_hash)
  where device_credential_hash is not null;

create table if not exists public.uxr_device_pairing_codes (
  code_hash text primary key,
  organization_id text not null,
  user_id text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists uxr_pairing_codes_expiry_idx
  on public.uxr_device_pairing_codes (expires_at) where consumed_at is null;

create table if not exists public.uxr_device_commands (
  command_id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.uxr_paired_devices(id) on delete cascade,
  organization_id text not null,
  session_id uuid not null references public.uxr_sessions(id) on delete cascade,
  command_type text not null check (command_type in ('start-session','stop-session')),
  payload jsonb not null,
  expires_at timestamptz not null,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists uxr_device_commands_pending_idx
  on public.uxr_device_commands (device_id, created_at)
  where acknowledged_at is null;
create index if not exists uxr_device_commands_expiry_idx
  on public.uxr_device_commands (expires_at);

alter table public.uxr_device_pairing_codes enable row level security;
alter table public.uxr_device_commands enable row level security;
-- No direct client access. Only the UXR server-side service role may use these tables.
