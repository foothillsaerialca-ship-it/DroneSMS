-- File purpose: Records which saved site brief a JHA's applied values came from (Smart Site step 7), so the job packet can
-- show that brief's details beside the accepted values.
-- Fallback/error behavior: the brief must be saved to the same job; a deleted brief clears the link and leaves the JHA
-- values unchanged. The link alone does not mark Safety Manager review or RPIC acceptance stale: the values it brought in
-- do, as before.
-- Known issues: none.

alter table public.jha_assessments
  add column if not exists site_brief_snapshot_id uuid references public.site_intel_snapshots(id) on delete set null;

comment on column public.jha_assessments.site_brief_snapshot_id is
  'The saved site brief whose suggestions were last applied to this JHA; shown in the job packet.';

create index if not exists jha_assessments_site_brief_snapshot_idx
  on public.jha_assessments (site_brief_snapshot_id) where site_brief_snapshot_id is not null;

-- Runs as the writer, so row-level security also keeps the brief within the writer's organization.
create or replace function public.guard_jha_site_brief_snapshot()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.site_brief_snapshot_id is not null and not exists (
    select 1 from public.site_intel_snapshots s
    where s.id = new.site_brief_snapshot_id and s.job_id = new.job_id
  ) then
    raise exception 'The site brief does not belong to this job.';
  end if;
  return new;
end
$$;

revoke all on function public.guard_jha_site_brief_snapshot() from public, anon, authenticated;

drop trigger if exists guard_jha_site_brief_snapshot on public.jha_assessments;
create trigger guard_jha_site_brief_snapshot
  before insert or update of site_brief_snapshot_id, job_id on public.jha_assessments
  for each row execute function public.guard_jha_site_brief_snapshot();
