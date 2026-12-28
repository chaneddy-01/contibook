-- 콘티북용 Supabase 설정.
-- Supabase 대시보드 → SQL Editor → New query 에 이 파일 내용을 통째로 붙여 넣고 Run.
-- 여러 번 실행해도 괜찮고, 이미 올린 악보와 콘티는 지워지지 않는다.

-- 팀 로그인인지 확인한다. 다른 계정이나 로그인 안 한 사람은 아무것도 볼 수 없다.
create or replace function public.is_team() returns boolean
  language sql stable set search_path = ''
  as $$ select coalesce((select auth.jwt()) ->> 'email' = 'team@contibook.invalid', false) $$;

-- 곡(songs)과 콘티(sets). v는 고칠 때마다 1씩 늘어, 두 사람이 동시에 고쳐도 서로 덮어쓰지 않게 한다.
create table if not exists public.docs (
  col        text not null check (col in ('songs', 'sets')),
  id         text not null check (id ~ '^[a-f0-9]{32}$'),
  v          integer not null default 1 check (v > 0),
  data       jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 60000),
  updated_at timestamptz not null default now(),
  primary key (col, id)
);
alter table public.docs enable row level security;
drop policy if exists "team only" on public.docs;
create policy "team only" on public.docs for all to authenticated
  using ((select public.is_team())) with check ((select public.is_team()));
revoke all on public.docs from anon;
grant select, insert, update, delete on public.docs to authenticated;

-- 악보 PDF 보관함. 비공개이고, PDF만 50MB까지 받는다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('scores', 'scores', false, 52428800, array['application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "contibook team only" on storage.objects;
create policy "contibook team only" on storage.objects for all to authenticated
  using (bucket_id = 'scores' and (select public.is_team()))
  with check (bucket_id = 'scores' and (select public.is_team()));

-- 한 사람이 고치면 다른 사람 화면에 바로 알린다.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'docs') then
    alter publication supabase_realtime add table public.docs;
  end if;
end $$;
