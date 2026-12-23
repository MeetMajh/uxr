-- Add first-class macOS host support to the platform-neutral Device Bridge.
-- Preserve existing Windows inventory records and approvals.

begin;

alter table public.uxr_device_applications
  drop constraint if exists uxr_device_applications_application_id_check,
  drop constraint if exists uxr_device_applications_source_check,
  drop constraint if exists uxr_device_applications_launch_kind_check;

alter table public.uxr_device_applications
  add constraint uxr_device_applications_application_id_check
    check (application_id ~ '^(winapp|macapp)_[a-f0-9]{24}$'),
  add constraint uxr_device_applications_source_check
    check (source in ('start-menu','windows-apps-folder','registry','applications-directory','system-applications','other')),
  add constraint uxr_device_applications_launch_kind_check
    check (launch_kind in ('executable','appsfolder','appbundle'));

drop function if exists public.uxr_pair_device(text, text, text);
create function public.uxr_pair_device(p_code_hash text, p_device_name text, p_token_hash text, p_platform text default 'windows')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_code public.uxr_device_pairing_codes%rowtype; v_device public.uxr_paired_devices%rowtype;
begin
  if p_platform not in ('windows','macos') then raise exception 'DEVICE_PLATFORM_UNSUPPORTED'; end if;
  update public.uxr_device_pairing_codes
    set consumed_at = now()
    where code_hash = p_code_hash and consumed_at is null and expires_at > now()
    returning * into v_code;
  if not found then raise exception 'PAIRING_CODE_INVALID_OR_EXPIRED'; end if;
  insert into public.uxr_paired_devices (
    organization_id, user_id, device_credential_hash, device_name, platform, status, last_seen_at
  ) values (
    v_code.organization_id, v_code.user_id, p_token_hash, p_device_name, p_platform, 'active', now()
  ) returning * into v_device;
  return jsonb_build_object(
    'id', v_device.id, 'organization_id', v_device.organization_id,
    'user_id', v_device.user_id, 'device_name', v_device.device_name,
    'platform', v_device.platform, 'status', v_device.status,
    'created_at', v_device.created_at, 'last_seen_at', v_device.last_seen_at
  );
end;
$$;

revoke all on function public.uxr_pair_device(text, text, text, text) from public, anon, authenticated;
grant execute on function public.uxr_pair_device(text, text, text, text) to service_role;

commit;
