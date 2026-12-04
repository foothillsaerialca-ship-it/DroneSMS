-- File purpose: Stores saved site briefs (Smart Site Intelligence step 2) so each job keeps a record of the airspace,
-- obstacle, weather and other data that was known when it was planned.
-- Fallback/error behavior: browser writes are limited to inserts by organization members with a write role; saved
-- briefs cannot be edited or deleted from the browser and are removed only with their job or organization.
-- Known issues: briefs are kept until their job is deleted; add a retention policy if storage becomes a concern.

create table if not exists public.site_intel_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  created_by_user_id uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  -- Identifies the request (location, date, radius) so a repeat request within a few minutes can reuse this brief.
  request_key text not null check (char_length(request_key) between 1 and 300),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  location_source text not null check (location_source in ('coordinates', 'address')),
  matched_address text check (matched_address is null or char_length(matched_address) <= 300),
  planning_date date not null,
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  obstacle_radius_nm numeric(4, 2) not null check (obstacle_radius_nm between 0.1 and 3),
  authorization_status text not null check (authorization_status in (
    'restricted', 'near_boundary', 'authorization_required_no_laanc', 'laanc_further_coordination',
    'laanc_likely', 'not_required_likely', 'unknown'
  )),
  brief_version smallint not null check (brief_version >= 1),
  brief jsonb not null check (jsonb_typeof(brief) = 'object'),
  -- A brief is normally 20-60 KB; the cap stops oversized writes from filling the database.
  constraint site_intel_snapshots_brief_size check (pg_column_size(brief) <= 524288)
);

comment on table public.site_intel_snapshots is
  'Saved preflight site briefs from the site-intel Edge Function. A planning aid, not an FAA authorization.';

create index if not exists site_intel_snapshots_job_created_idx
  on public.site_intel_snapshots (job_id, created_at desc);
create index if not exists site_intel_snapshots_organization_idx
  on public.site_intel_snapshots (organization_id);
create index if not exists site_intel_snapshots_created_by_idx
  on public.site_intel_snapshots (created_by_user_id);

-- The job must belong to the snapshot's organization for every writer, including server-side roles.
create or replace function public.guard_site_intel_snapshot_job()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not exists (
    select 1 from public.jobs j
    where j.id = new.job_id and j.organization_id = new.organization_id
  ) then
    raise exception 'The job does not belong to this organization.';
  end if;
  return new;
end
$$;

revoke all on function public.guard_site_intel_snapshot_job() from public, anon, authenticated;

drop trigger if exists guard_site_intel_snapshot_job on public.site_intel_snapshots;
create trigger guard_site_intel_snapshot_job
  before insert or update on public.site_intel_snapshots
  for each row execute function public.guard_site_intel_snapshot_job();

-- Read-only members cannot save briefs, matching the other job tables.
drop trigger if exists enforce_organization_write_role on public.site_intel_snapshots;
create trigger enforce_organization_write_role
  before insert or update or delete on public.site_intel_snapshots
  for each row execute function public.enforce_organization_write_role();

alter table public.site_intel_snapshots enable row level security;

-- Browsers may read and insert only; saved briefs are a record and are not edited or deleted from the app.
revoke all on public.site_intel_snapshots from anon, authenticated;
grant select, insert on public.site_intel_snapshots to authenticated;

drop policy if exists "Members can view organization site briefs" on public.site_intel_snapshots;
create policy "Members can view organization site briefs"
  on public.site_intel_snapshots
  for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.organization_id = site_intel_snapshots.organization_id
    )
  );

drop policy if exists "Members can save organization site briefs" on public.site_intel_snapshots;
create policy "Members can save organization site briefs"
  on public.site_intel_snapshots
  for insert
  to authenticated
  with check (
    created_by_user_id = (select auth.uid())
    and exists (
      select 1 from public.profiles
      where profiles.id = (select auth.uid())
        and profiles.organization_id = site_intel_snapshots.organization_id
    )
    and exists (
      select 1 from public.jobs
      where jobs.id = site_intel_snapshots.job_id
        and jobs.organization_id = site_intel_snapshots.organization_id
    )
  );
