-- UXR Device Bridge durable runtime store.
-- All mutating RPCs are SECURITY DEFINER and server-service-role only. Device tokens
-- are never stored in plaintext; only SHA-256 hashes are persisted.

alter table public.uxr_paired_devices
  add column if not exists device_credential_hash text,
  add column if not exists reservation_id text,
  add column if not exists reservation_expires_at timestamptz,
  add column if not exists last_command_at timestamptz,
  add column if not exists revoked_at timestamptz;

-- The original public-key field is reserved for a future proof-of-possession
-- enrollment flow. Do not overload it with the opaque bearer-token hash.
alter table public.uxr_paired_devices alter column device_public_key drop not null;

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
create index if not exists uxr_device_pairing_codes_expiry_idx
  on public.uxr_device_pairing_codes (expires_at) where consumed_at is null;

create table if not exists public.uxr_device_applications (
  device_id uuid not null references public.uxr_paired_devices(id) on delete cascade,
  application_id text not null check (application_id ~ '^(winapp|macapp)_[a-f0-9]{24}$'),
  name text not null,
  publisher text,
  version text,
  source text not null check (source in ('start-menu','windows-apps-folder','registry','applications-directory','system-applications','other')),
  launch_kind text not null check (launch_kind in ('executable','appsfolder','appbundle')),
  discovered_at timestamptz not null default now(),
  authorization text not null default 'pending' check (authorization in ('pending','approved','blocked')),
  authorized_by text,
  authorized_at timestamptz,
  primary key (device_id, application_id)
);
create index if not exists uxr_device_applications_authorized_idx
  on public.uxr_device_applications (device_id, authorization, name);

create table if not exists public.uxr_device_leases (
  session_id uuid primary key references public.uxr_sessions(id) on delete cascade,
  device_id uuid not null references public.uxr_paired_devices(id) on delete cascade,
  organization_id text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists uxr_device_leases_device_expiry_idx
  on public.uxr_device_leases (device_id, expires_at);

-- Pair-code consumption and device creation occur in one transaction.
create or replace function public.uxr_pair_device(p_code_hash text, p_device_name text, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_code public.uxr_device_pairing_codes%rowtype; v_device public.uxr_paired_devices%rowtype;
begin
  update public.uxr_device_pairing_codes
    set consumed_at = now()
    where code_hash = p_code_hash and consumed_at is null and expires_at > now()
    returning * into v_code;
  if not found then raise exception 'PAIRING_CODE_INVALID_OR_EXPIRED'; end if;
  insert into public.uxr_paired_devices (
    organization_id, user_id, device_credential_hash,
    device_name, platform, status, last_seen_at
  ) values (
    v_code.organization_id, v_code.user_id, p_token_hash,
    p_device_name, 'windows', 'active', now()
  ) returning * into v_device;
  return jsonb_build_object(
    'id', v_device.id, 'organization_id', v_device.organization_id,
    'user_id', v_device.user_id, 'device_name', v_device.device_name,
    'platform', v_device.platform, 'status', v_device.status,
    'created_at', v_device.created_at, 'last_seen_at', v_device.last_seen_at
  );
end;
$$;

-- Device inventory is upserted without overwriting an existing organization approval.
create or replace function public.uxr_report_device_inventory(p_token_hash text, p_applications jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_device_id uuid; v_app jsonb; v_accepted integer := 0; v_pending integer := 0; v_approved integer := 0;
begin
  select id into v_device_id from public.uxr_paired_devices
    where device_credential_hash = p_token_hash and status = 'active' for update;
  if not found then raise exception 'DEVICE_NOT_AUTHORIZED'; end if;
  if jsonb_typeof(p_applications) <> 'array' or jsonb_array_length(p_applications) > 500 then
    raise exception 'DEVICE_INVENTORY_INVALID';
  end if;
  update public.uxr_paired_devices set last_seen_at = now() where id = v_device_id;
  for v_app in select value from jsonb_array_elements(p_applications) loop
    if coalesce(v_app->>'applicationId','') !~ '^(winapp|macapp)_[a-f0-9]{24}$'
      or length(coalesce(v_app->>'name','')) < 1 or length(v_app->>'name') > 120
      or length(coalesce(v_app->>'publisher','')) > 160 or length(coalesce(v_app->>'version','')) > 60
      or coalesce(v_app->>'source','') not in ('start-menu','windows-apps-folder','registry','applications-directory','system-applications','other')
      or coalesce(v_app->>'launchKind','') not in ('executable','appsfolder','appbundle') then
      raise exception 'DEVICE_INVENTORY_INVALID';
    end if;
    insert into public.uxr_device_applications (
      device_id, application_id, name, publisher, version, source, launch_kind, discovered_at
    ) values (
      v_device_id, v_app->>'applicationId', v_app->>'name', nullif(v_app->>'publisher',''),
      nullif(v_app->>'version',''), v_app->>'source', v_app->>'launchKind', now()
    ) on conflict (device_id, application_id) do update set
      name = excluded.name, publisher = excluded.publisher, version = excluded.version,
      source = excluded.source, launch_kind = excluded.launch_kind, discovered_at = now();
    v_accepted := v_accepted + 1;
  end loop;
  select count(*) filter (where authorization = 'pending'),
         count(*) filter (where authorization = 'approved')
    into v_pending, v_approved
    from public.uxr_device_applications where device_id = v_device_id;
  return jsonb_build_object('accepted', v_accepted, 'pending', v_pending, 'approved', v_approved);
end;
$$;

-- Serialize reservations on the paired-device row to prevent concurrent sessions
-- from claiming a single workstation.
create or replace function public.uxr_reserve_device(
  p_device_id uuid, p_organization_id text, p_user_id text, p_is_admin boolean, p_reservation_id text
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_device public.uxr_paired_devices%rowtype;
begin
  select * into v_device from public.uxr_paired_devices where id = p_device_id for update;
  if not found or v_device.organization_id <> p_organization_id or v_device.status <> 'active' then
    raise exception 'DEVICE_NOT_FOUND_OR_REVOKED';
  end if;
  if v_device.user_id <> p_user_id and not p_is_admin then raise exception 'DEVICE_ACCESS_FORBIDDEN'; end if;
  if v_device.last_seen_at is null or v_device.last_seen_at < now() - interval '45 seconds' then raise exception 'DEVICE_OFFLINE'; end if;
  delete from public.uxr_device_leases where device_id = p_device_id and expires_at <= now();
  if v_device.reservation_id is not null and v_device.reservation_expires_at > now() then raise exception 'DEVICE_BUSY'; end if;
  if exists (select 1 from public.uxr_device_leases where device_id = p_device_id and expires_at > now()) then raise exception 'DEVICE_BUSY'; end if;
  update public.uxr_paired_devices set reservation_id = p_reservation_id,
    reservation_expires_at = now() + interval '2 minutes' where id = p_device_id;
  return true;
end;
$$;

create or replace function public.uxr_release_device_reservation(p_device_id uuid, p_reservation_id text)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  with released as (
    update public.uxr_paired_devices set reservation_id = null, reservation_expires_at = null
    where id = p_device_id and reservation_id = p_reservation_id returning id
  ) select exists(select 1 from released);
$$;

create or replace function public.uxr_enqueue_device_command(
  p_device_id uuid, p_reservation_id text, p_command_id uuid, p_session_id uuid,
  p_command_type text, p_payload jsonb, p_command_expires_at timestamptz, p_session_expires_at timestamptz
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_device public.uxr_paired_devices%rowtype;
begin
  select * into v_device from public.uxr_paired_devices where id = p_device_id for update;
  if not found or v_device.status <> 'active' then raise exception 'DEVICE_NOT_AVAILABLE'; end if;
  if v_device.last_seen_at is null or v_device.last_seen_at < now() - interval '45 seconds' then raise exception 'DEVICE_OFFLINE'; end if;
  if v_device.reservation_id is distinct from p_reservation_id or v_device.reservation_expires_at is null or v_device.reservation_expires_at <= now() then raise exception 'DEVICE_RESERVATION_LOST'; end if;
  if exists (select 1 from public.uxr_device_leases where device_id = p_device_id and expires_at > now()) then raise exception 'DEVICE_BUSY'; end if;
  if p_command_type <> 'start-session' then raise exception 'DEVICE_COMMAND_TYPE_INVALID'; end if;
  insert into public.uxr_device_commands(command_id, device_id, organization_id, session_id, command_type, payload, expires_at)
  values(p_command_id, p_device_id, v_device.organization_id, p_session_id, p_command_type, p_payload, p_command_expires_at);
  insert into public.uxr_device_leases(session_id, device_id, organization_id, expires_at)
  values(p_session_id, p_device_id, v_device.organization_id, p_session_expires_at);
  update public.uxr_paired_devices set reservation_id = null, reservation_expires_at = null, last_command_at = now()
    where id = p_device_id;
  return true;
end;
$$;

create or replace function public.uxr_next_device_command(p_token_hash text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_device_id uuid; v_command public.uxr_device_commands%rowtype;
begin
  select id into v_device_id from public.uxr_paired_devices
    where device_credential_hash = p_token_hash and status = 'active' for update;
  if not found then raise exception 'DEVICE_NOT_AUTHORIZED'; end if;
  update public.uxr_paired_devices set last_seen_at = now() where id = v_device_id;
  select * into v_command from public.uxr_device_commands
    where device_id = v_device_id and acknowledged_at is null order by created_at limit 1 for update;
  if not found then return jsonb_build_object('device_id', v_device_id); end if;
  if v_command.expires_at <= now() then
    update public.uxr_device_commands set acknowledged_at = now() where command_id = v_command.command_id;
    delete from public.uxr_device_leases where session_id = v_command.session_id;
    return jsonb_build_object('device_id', v_device_id, 'expired_session_id', v_command.session_id);
  end if;
  return jsonb_build_object('device_id', v_device_id, 'command', v_command.payload);
end;
$$;

create or replace function public.uxr_ack_device_command(p_token_hash text, p_command_id uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_device_id uuid; v_count integer;
begin
  select id into v_device_id from public.uxr_paired_devices where device_credential_hash = p_token_hash and status = 'active';
  if not found then raise exception 'DEVICE_NOT_AUTHORIZED'; end if;
  update public.uxr_device_commands set acknowledged_at = now()
    where command_id = p_command_id and device_id = v_device_id and acknowledged_at is null;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'DEVICE_COMMAND_NOT_FOUND'; end if;
  return true;
end;
$$;

create or replace function public.uxr_cancel_device_session(p_session_id uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.uxr_device_commands where session_id = p_session_id;
  delete from public.uxr_device_leases where session_id = p_session_id;
  return true;
end;
$$;

create or replace function public.uxr_revoke_device(p_device_id uuid, p_organization_id text, p_user_id text, p_is_admin boolean)
returns text[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_device public.uxr_paired_devices%rowtype; v_sessions text[];
begin
  select * into v_device from public.uxr_paired_devices where id = p_device_id and organization_id = p_organization_id for update;
  if not found then raise exception 'DEVICE_NOT_FOUND'; end if;
  if v_device.user_id <> p_user_id and not p_is_admin then raise exception 'DEVICE_ACCESS_FORBIDDEN'; end if;
  select coalesce(array_agg(session_id::text), array[]::text[]) into v_sessions
    from public.uxr_device_leases where device_id = p_device_id and expires_at > now();
  update public.uxr_paired_devices set status = 'revoked', revoked_at = now(), reservation_id = null, reservation_expires_at = null where id = p_device_id;
  delete from public.uxr_device_commands where device_id = p_device_id;
  delete from public.uxr_device_leases where device_id = p_device_id;
  return v_sessions;
end;
$$;

create or replace function public.uxr_revoke_self_device(p_token_hash text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_device public.uxr_paired_devices%rowtype; v_sessions text[];
begin
  select * into v_device from public.uxr_paired_devices where device_credential_hash = p_token_hash and status = 'active' for update;
  if not found then raise exception 'DEVICE_NOT_AUTHORIZED'; end if;
  select coalesce(array_agg(session_id::text), array[]::text[]) into v_sessions
    from public.uxr_device_leases where device_id = v_device.id and expires_at > now();
  update public.uxr_paired_devices set status = 'revoked', revoked_at = now(), reservation_id = null, reservation_expires_at = null where id = v_device.id;
  delete from public.uxr_device_commands where device_id = v_device.id;
  delete from public.uxr_device_leases where device_id = v_device.id;
  return jsonb_build_object('device_id', v_device.id, 'session_ids', to_jsonb(v_sessions));
end;
$$;

alter table public.uxr_device_applications enable row level security;
alter table public.uxr_device_leases enable row level security;

-- Control-plane service role only; browser and paired-device clients never query these tables directly.
revoke all on table public.uxr_paired_devices, public.uxr_device_pairing_codes,
  public.uxr_device_commands, public.uxr_device_applications, public.uxr_device_leases
  from anon, authenticated;
grant all on table public.uxr_paired_devices, public.uxr_device_pairing_codes,
  public.uxr_device_commands, public.uxr_device_applications, public.uxr_device_leases
  to service_role;

revoke all on function public.uxr_pair_device(text,text,text) from public, anon, authenticated;
revoke all on function public.uxr_report_device_inventory(text,jsonb) from public, anon, authenticated;
revoke all on function public.uxr_reserve_device(uuid,text,text,boolean,text) from public, anon, authenticated;
revoke all on function public.uxr_release_device_reservation(uuid,text) from public, anon, authenticated;
revoke all on function public.uxr_enqueue_device_command(uuid,text,uuid,uuid,text,jsonb,timestamptz,timestamptz) from public, anon, authenticated;
revoke all on function public.uxr_next_device_command(text) from public, anon, authenticated;
revoke all on function public.uxr_ack_device_command(text,uuid) from public, anon, authenticated;
revoke all on function public.uxr_cancel_device_session(uuid) from public, anon, authenticated;
revoke all on function public.uxr_revoke_device(uuid,text,text,boolean) from public, anon, authenticated;
revoke all on function public.uxr_revoke_self_device(text) from public, anon, authenticated;
grant execute on function public.uxr_pair_device(text,text,text) to service_role;
grant execute on function public.uxr_report_device_inventory(text,jsonb) to service_role;
grant execute on function public.uxr_reserve_device(uuid,text,text,boolean,text) to service_role;
grant execute on function public.uxr_release_device_reservation(uuid,text) to service_role;
grant execute on function public.uxr_enqueue_device_command(uuid,text,uuid,uuid,text,jsonb,timestamptz,timestamptz) to service_role;
grant execute on function public.uxr_next_device_command(text) to service_role;
grant execute on function public.uxr_ack_device_command(text,uuid) to service_role;
grant execute on function public.uxr_cancel_device_session(uuid) to service_role;
grant execute on function public.uxr_revoke_device(uuid,text,text,boolean) to service_role;
grant execute on function public.uxr_revoke_self_device(text) to service_role;
