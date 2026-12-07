-- File purpose: Links a brief saved to a converted proposal to the proposal's job as it is saved, under a lock that
-- conversion also takes, so a site check that finishes while the proposal is being converted is never left off the job.
-- Fallback/error behavior: the insert waits for an in-progress conversion to finish, then reads its job; a conversion
-- that starts after the insert waits for the insert, then links the brief itself (convert_proposal_to_job).
-- Known issues: none.

create or replace function public.fill_site_intel_snapshot_job()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  converted uuid;
begin
  if new.proposal_id is not null and new.job_id is null then
    -- FOR SHARE waits for convert_proposal_to_job, which holds the proposal row FOR UPDATE until it commits.
    select p.converted_job_id into converted
    from public.proposals p
    where p.id = new.proposal_id
    for share;
    new.job_id := converted;
  end if;
  return new;
end
$$;

revoke all on function public.fill_site_intel_snapshot_job() from public, anon, authenticated;

-- Named to run before guard_site_intel_snapshot_job (triggers fire in name order), so the guard checks the filled job.
drop trigger if exists fill_site_intel_snapshot_job on public.site_intel_snapshots;
create trigger fill_site_intel_snapshot_job
  before insert on public.site_intel_snapshots
  for each row execute function public.fill_site_intel_snapshot_job();
