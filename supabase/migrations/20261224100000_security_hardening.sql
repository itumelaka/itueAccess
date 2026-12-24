-- Security hardening. Selamat dijalankan sebelum atau selepas deploy aplikasi.

-- 1. Fungsi tetamu hanya boleh dipanggil oleh server (service_role).
--    "revoke from public" sahaja tidak membuang grant terus kepada anon/authenticated.
revoke all on function public.register_guest_self_service(text, text, text, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.register_guest_self_service(text, text, text, text, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.check_out_guest_self_service(text, uuid)
  from public, anon, authenticated;

revoke all on function public.is_admin() from anon;
revoke all on function public.check_in(text, uuid) from anon;
revoke all on function public.check_out(uuid) from anon;
revoke all on function public.register_guest(uuid, text, text, text, uuid) from anon;
revoke all on function public.admin_check_out_guest(uuid, uuid) from anon;
revoke all on function public.admin_check_out_user(uuid, uuid, text) from anon;
revoke all on function public.mark_pending_profile_notified(uuid) from anon;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

-- Jadual sejarah hanya ditulis melalui fungsi security definer.
revoke insert, update, delete, truncate, references, trigger
  on public.visits, public.audit_logs from authenticated;
revoke all on public.profiles, public.locations, public.visits, public.audit_logs,
  public.import_batches, public.import_issues from anon;

-- 2. Akses baca yang diperlukan oleh route tetamu di server.
grant select on public.visits to service_role;
grant select on public.guest_self_service_tokens to service_role;

-- 3. Status penghantaran arkib: satu baris bagi setiap pergerakan.
create table public.visit_archive_syncs (
  visit_id uuid not null references public.visits(id) on delete cascade,
  movement text not null check (movement in ('MASUK', 'KELUAR')),
  state text not null default 'PENDING' check (state in ('PENDING', 'SYNCED', 'FAILED')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (visit_id, movement)
);

create index visit_archive_syncs_unsent
  on public.visit_archive_syncs(updated_at)
  where state <> 'SYNCED';

alter table public.visit_archive_syncs enable row level security;
revoke all on public.visit_archive_syncs from public, anon, authenticated;
grant select on public.visit_archive_syncs to authenticated;
grant select, insert, update on public.visit_archive_syncs to service_role;

create policy admin_select_visit_archive_syncs on public.visit_archive_syncs
for select to authenticated
using (public.is_admin());

-- Rekod lama dianggap sudah diarkib supaya tidak dihantar semula ke Sheet.
insert into public.visit_archive_syncs (visit_id, movement, state)
select id, 'MASUK', 'SYNCED' from public.visits
union all
select id, 'KELUAR', 'SYNCED' from public.visits where check_out_at is not null;

-- 4. Audit log bagi tindakan admin.
create or replace function public.audit_admin_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_action text;
  v_reason text;
begin
  -- Skrip server (service_role) dan SQL Editor tiada auth.uid().
  if v_actor is null then return new; end if;

  if tg_table_name = 'profiles' then
    if (new.role, new.status, new.category, new.display_name)
       is not distinct from (old.role, old.status, old.category, old.display_name) then
      return new;
    end if;
    if new.id = v_actor and (new.role, new.status) is distinct from (old.role, old.status) then
      raise exception 'Admin cannot change their own role or status';
    end if;
    v_action := case
      when new.role is distinct from old.role then 'ADMIN_CHANGE_ROLE'
      when new.status is distinct from old.status then 'ADMIN_CHANGE_STATUS'
      else 'ADMIN_UPDATE_PROFILE'
    end;
    v_reason := 'Dikemas kini melalui panel pengguna';
  elsif tg_table_name = 'locations' then
    v_action := case when tg_op = 'INSERT' then 'ADMIN_CREATE_LOCATION' else 'ADMIN_UPDATE_LOCATION' end;
    v_reason := 'Dikemas kini melalui panel lokasi';
  else
    v_action := case when tg_op = 'INSERT' then 'ADMIN_REGISTER_GUEST' else 'ADMIN_CHECK_OUT_GUEST' end;
    v_reason := 'Direkod melalui kaunter tetamu';
  end if;

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, reason
  ) values (
    v_actor, v_action, tg_table_name, new.id,
    case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end,
    to_jsonb(new), v_reason
  );
  return new;
end;
$$;

revoke all on function public.audit_admin_change() from public, anon, authenticated;

create trigger audit_profiles_change
after update on public.profiles
for each row execute function public.audit_admin_change();

create trigger audit_locations_change
after insert or update on public.locations
for each row execute function public.audit_admin_change();

-- Checkout pengguna sudah dilog oleh admin_check_out_user, jadi tetamu sahaja di sini.
create trigger audit_guest_visit_insert
after insert on public.visits
for each row when (new.person_type = 'GUEST')
execute function public.audit_admin_change();

create trigger audit_guest_visit_checkout
after update of check_out_at on public.visits
for each row when (
  new.person_type = 'GUEST' and old.check_out_at is null and new.check_out_at is not null
)
execute function public.audit_admin_change();
