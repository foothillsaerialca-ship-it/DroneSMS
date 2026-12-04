-- File purpose: Makes saved site briefs server-authored. Only the site-intel Edge Function (service role) can save a
-- brief, after checking the caller's job access and write role, so a member cannot store a fabricated brief that others
-- would receive as source data. The database also sets created_at, so no writer can backdate or future-date a brief.
-- Fallback/error behavior: browser inserts now fail with a permission error; reads are unchanged.
-- Known issues: the write-role check for saves moves into the Edge Function, because the service role bypasses
-- enforce_organization_write_role; the job/organization guard still applies to every writer.

-- Browsers can only read saved briefs.
drop policy if exists "Members can save organization site briefs" on public.site_intel_snapshots;
revoke insert, update, delete on public.site_intel_snapshots from anon, authenticated;
grant select, insert on public.site_intel_snapshots to service_role;

-- The database decides when a brief was saved, for every writer.
create or replace function public.stamp_site_intel_snapshot_time()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.created_at := old.created_at;
  end if;
  return new;
end
$$;

revoke all on function public.stamp_site_intel_snapshot_time() from public, anon, authenticated;

drop trigger if exists stamp_site_intel_snapshot_time on public.site_intel_snapshots;
create trigger stamp_site_intel_snapshot_time
  before insert or update on public.site_intel_snapshots
  for each row execute function public.stamp_site_intel_snapshot_time();
