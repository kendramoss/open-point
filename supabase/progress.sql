-- open-point: one table for your saved progress.
-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run.

create table if not exists public.progress (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,          -- e.g. "srs|italian|<position>" or "learn|italian"
  value jsonb not null,       -- { "v": <value>, "t": <last changed, ms> }
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Each person can only see and change their own rows.
alter table public.progress enable row level security;

drop policy if exists "own progress" on public.progress;
create policy "own progress" on public.progress
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Keep updated_at current on every change.
create or replace function public.progress_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists progress_touch on public.progress;
create trigger progress_touch before update on public.progress
  for each row execute function public.progress_touch();
