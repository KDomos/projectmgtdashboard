create table if not exists public.workspace_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.workspace_snapshots enable row level security;

drop policy if exists "Users can read their workspace" on public.workspace_snapshots;
create policy "Users can read their workspace"
  on public.workspace_snapshots
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can create their workspace" on public.workspace_snapshots;
create policy "Users can create their workspace"
  on public.workspace_snapshots
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their workspace" on public.workspace_snapshots;
create policy "Users can update their workspace"
  on public.workspace_snapshots
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create or replace function public.set_workspace_snapshot_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_workspace_snapshot_updated_at on public.workspace_snapshots;
create trigger set_workspace_snapshot_updated_at
  before update on public.workspace_snapshots
  for each row execute function public.set_workspace_snapshot_updated_at();

grant select, insert, update on public.workspace_snapshots to authenticated;
