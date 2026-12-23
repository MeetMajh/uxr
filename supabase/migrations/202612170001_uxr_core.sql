-- Universal Experience Runtime core persistence schema.
-- Apply to a dedicated Supabase project or adapt table names into an existing platform.
-- Service-role access is server-only; browser clients receive no direct write policies.

create extension if not exists pgcrypto;

create table if not exists public.uxr_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  resource_id text not null,
  adapter_key text not null,
  delivery_adapter_id text not null,
  status text not null check (status in ('provisioning','awaiting_host','connecting','active','stopping','ended','failed')),
  created_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  provider_session_id text,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists uxr_sessions_org_created_idx on public.uxr_sessions (organization_id, created_at desc);
create index if not exists uxr_sessions_expiry_idx on public.uxr_sessions (expires_at) where status not in ('ended','failed');

create table if not exists public.uxr_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  actor_user_id text not null,
  action text not null,
  resource_id text,
  session_id uuid references public.uxr_sessions(id) on delete set null,
  occurred_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb
);
create index if not exists uxr_audit_org_time_idx on public.uxr_audit_events (organization_id, occurred_at desc);

create table if not exists public.uxr_resource_manifests (
  resource_id text not null,
  organization_id text not null,
  manifest jsonb not null,
  rights_status text not null check (rights_status in ('approved','pending_review','restricted','rejected')),
  availability text not null check (availability in ('available','planned','disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, resource_id)
);

create table if not exists public.uxr_paired_devices (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  user_id text not null,
  device_public_key text not null,
  device_name text not null,
  platform text not null check (platform in ('windows','macos','linux','android','ios','other')),
  status text not null default 'pending' check (status in ('pending','active','revoked')),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists uxr_devices_org_user_idx on public.uxr_paired_devices (organization_id, user_id, status);

alter table public.uxr_sessions enable row level security;
alter table public.uxr_audit_events enable row level security;
alter table public.uxr_resource_manifests enable row level security;
alter table public.uxr_paired_devices enable row level security;

-- No direct client policies are created. The control plane validates OIDC membership
-- and writes through a service-role key kept exclusively on the server.
