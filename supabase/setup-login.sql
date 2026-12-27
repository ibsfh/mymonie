-- Locks the mymonie table to one signed-in person. Safe to run more than once.
-- First create your user: Authentication > Users > Add user.
-- Either everything below succeeds or nothing changes.
begin;

do $$
declare
  me text;
  n  int;
  p  record;
begin
  select count(*), min(id::text) into n, me from auth.users;
  if n <> 1 then
    raise exception 'Expected exactly 1 user under Authentication, found %. Nothing was changed.', n;
  end if;

  select count(*) into n from public.mymonie where user_id = 'sifaah';
  if n > 1 then
    raise exception 'Found % saved rows instead of 1. Nothing was changed.', n;
  end if;

  -- Hand the existing data to your new login.
  if not exists (select 1 from public.mymonie where user_id = me) then
    update public.mymonie set user_id = me where user_id = 'sifaah';
  end if;

  -- Remove any older rules, which may have allowed everyone in.
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'mymonie' loop
    execute format('drop policy %I on public.mymonie', p.policyname);
  end loop;
end $$;

create unique index if not exists mymonie_one_row_per_user on public.mymonie (user_id);

alter table public.mymonie enable row level security;
revoke all on public.mymonie from anon, public;
revoke all on public.mymonie from authenticated;
grant select, insert, update on public.mymonie to authenticated;

create policy "Only my own row" on public.mymonie
  for all to authenticated
  using (user_id = (select auth.uid())::text)
  with check (user_id = (select auth.uid())::text);

commit;

-- Should show: protected = true, my_rows = 1
select
  (select relrowsecurity from pg_class where oid = 'public.mymonie'::regclass) as protected,
  (select count(*) from public.mymonie where user_id = (select id::text from auth.users)) as my_rows;
