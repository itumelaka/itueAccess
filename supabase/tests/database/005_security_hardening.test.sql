begin;

select plan(14);

select ok(not has_function_privilege('anon', 'public.register_guest_self_service(text,text,text,text,text,uuid)', 'execute'), 'anon cannot call legacy guest registration');
select ok(not has_function_privilege('anon', 'public.register_guest_self_service(text,text,text,text,text,text,uuid)', 'execute'), 'anon cannot call guest registration');
select ok(not has_function_privilege('anon', 'public.check_out_guest_self_service(text,uuid)', 'execute'), 'anon cannot call guest checkout');
select ok(not has_function_privilege('authenticated', 'public.register_guest_self_service(text,text,text,text,text,text,uuid)', 'execute'), 'signed-in users cannot bypass Turnstile');
select ok(has_function_privilege('service_role', 'public.register_guest_self_service(text,text,text,text,text,text,uuid)', 'execute'), 'server can still register guests');
select ok(has_function_privilege('authenticated', 'public.check_in(text,uuid)', 'execute'), 'signed-in users can still check in');
select ok(has_table_privilege('service_role', 'public.guest_self_service_tokens', 'select'), 'server can read guest sessions');
select ok(not has_table_privilege('authenticated', 'public.visit_archive_syncs', 'insert'), 'signed-in users cannot forge archive status');

insert into auth.users (id, email, raw_user_meta_data) values
  ('50000000-0000-0000-0000-000000000001', 'hard-user@example.test', '{"full_name":"User"}'),
  ('50000000-0000-0000-0000-000000000002', 'hard-admin@example.test', '{"full_name":"Admin"}');
update public.profiles set status = 'ACTIVE', role = 'ADMIN' where id = '50000000-0000-0000-0000-000000000002';

set local role authenticated;
select set_config('request.jwt.claim.sub', '50000000-0000-0000-0000-000000000002', true);

update public.profiles set status = 'ACTIVE', category = 'STAFF' where id = '50000000-0000-0000-0000-000000000001';
select is((select count(*) from public.audit_logs where action = 'ADMIN_CHANGE_STATUS' and entity_id = '50000000-0000-0000-0000-000000000001'), 1::bigint, 'approval is audited');

update public.profiles set role = 'ADMIN' where id = '50000000-0000-0000-0000-000000000001';
select is((select count(*) from public.audit_logs where action = 'ADMIN_CHANGE_ROLE'), 1::bigint, 'promotion is audited');

select throws_ok(
  $$update public.profiles set role = 'USER' where id = '50000000-0000-0000-0000-000000000002'$$,
  'P0001', 'Admin cannot change their own role or status', 'admin cannot demote themselves'
);

insert into public.locations (name, code) values ('Hardening', 'HARDENING-TEST');
select is((select count(*) from public.audit_logs where action = 'ADMIN_CREATE_LOCATION'), 1::bigint, 'new location is audited');

select public.register_guest((select id from public.locations where code = 'HARDENING-TEST'), 'Tetamu', 'Org', 'Lawatan', '51000000-0000-0000-0000-000000000001');
select public.admin_check_out_guest((select id from public.visits where check_in_request_id = '51000000-0000-0000-0000-000000000001'), '52000000-0000-0000-0000-000000000001');
select is((select count(*) from public.audit_logs where action in ('ADMIN_REGISTER_GUEST', 'ADMIN_CHECK_OUT_GUEST')), 2::bigint, 'counter guest check-in and checkout are audited');

set local role service_role;
select set_config('request.jwt.claim.sub', '', true);
select lives_ok(
  $$select public.register_guest_self_service('HARDENING-TEST', 'Tetamu', 'Org', 'Pegawai', 'Lawatan', repeat('b', 64), '51000000-0000-0000-0000-000000000002')$$,
  'self-service registration still works with audit triggers'
);

rollback;
