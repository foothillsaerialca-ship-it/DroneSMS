-- File purpose: Lets a saved site brief belong to a proposal (Smart Site step 6). The proposal page runs the brief from
-- the site address; when the proposal becomes a job, its briefs are linked to the job, so the JHA starts from them.
-- Fallback/error behavior: every brief belongs to a job, a proposal or both; the owners must be in the brief's organization,
-- for every writer. Briefs stay server-authored: browsers can only read them.
-- Known issues: proposals are soft-deleted in the app; a hard delete removes the proposal's briefs, including any linked to
-- its job.

alter table public.site_intel_snapshots
  add column if not exists proposal_id uuid references public.proposals(id) on delete cascade;
alter table public.site_intel_snapshots alter column job_id drop not null;

alter table public.site_intel_snapshots drop constraint if exists site_intel_snapshots_has_owner;
alter table public.site_intel_snapshots
  add constraint site_intel_snapshots_has_owner check (num_nonnulls(job_id, proposal_id) >= 1);

create index if not exists site_intel_snapshots_proposal_created_idx
  on public.site_intel_snapshots (proposal_id, created_at desc) where proposal_id is not null;

-- The job and the proposal must belong to the snapshot's organization for every writer, including server-side roles.
create or replace function public.guard_site_intel_snapshot_job()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.job_id is not null and not exists (
    select 1 from public.jobs j
    where j.id = new.job_id and j.organization_id = new.organization_id
  ) then
    raise exception 'The job does not belong to this organization.';
  end if;
  if new.proposal_id is not null and not exists (
    select 1 from public.proposals p
    where p.id = new.proposal_id and p.organization_id = new.organization_id
  ) then
    raise exception 'The proposal does not belong to this organization.';
  end if;
  return new;
end
$$;

revoke all on function public.guard_site_intel_snapshot_job() from public, anon, authenticated;

-- Unchanged from 20261030000000 except that the proposal's site briefs are linked to the new job.
create or replace function public.convert_proposal_to_job(target_proposal_id uuid)
returns public.jobs
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  source public.proposals;
  result public.jobs;
  proposal_number_value text;
begin
  select * into source
  from public.proposals
  where id = target_proposal_id and organization_id = public.current_user_organization_id()
  for update;
  if source.id is null then raise exception 'Proposal not found in your organization.'; end if;
  if not public.has_organization_role(source.organization_id, array['owner','admin','safety_manager','operator']::text[]) then
    raise exception 'Your organization role cannot convert proposals.';
  end if;
  select * into result from public.jobs where source_proposal_id = source.id limit 1;
  if result.id is not null then return result; end if;

  proposal_number_value := coalesce(nullif(source.proposal_number, ''), upper(left(source.id::text, 8)));
  insert into public.jobs(
    organization_id, user_id, name, service_type, location, planned_date, notes, status,
    source_proposal_id, source_proposal_number, client_name, contact_name, client_phone,
    client_email, site_address, preliminary_hazards, proposed_rpic_id,
    proposed_rpic_name, proposed_rpic_credentials, proposed_rpic_bio
  ) values (
    source.organization_id, auth.uid(), source.proposal_name, source.service_type,
    coalesce(nullif(source.site_address,''), source.client_name), current_date,
    'Created from proposal ' || proposal_number_value || '. Confirm planned date during Mission Planning / JHA.',
    'Planned', source.id, proposal_number_value, source.client_name, source.contact_name,
    source.phone, source.email, source.site_address, coalesce(source.hazard_assessment, '[]'::jsonb),
    source.proposed_rpic_id, source.proposed_rpic_name, source.proposed_rpic_credentials, source.proposed_rpic_bio
  ) returning * into result;

  insert into public.job_personnel(job_id, organization_id, personnel_id, assigned_role)
  select result.id, source.organization_id, p.id,
    case when item->>'proposed_role' in ('Crew Member', 'Safety Support', 'Other')
      then 'Ground Crew' else item->>'proposed_role' end
  from jsonb_array_elements(
    case when jsonb_typeof(source.proposal_personnel) = 'array'
      then source.proposal_personnel else '[]'::jsonb end
  ) entries(item)
  join public.personnel p on p.id::text = item->>'personnel_id'
    and p.organization_id = source.organization_id
  where item->>'proposed_role' in (
    'Pilot', 'Visual Observer', 'Payload Operator', 'Ground Crew',
    'Crew Member', 'Safety Support', 'Other'
  )
  on conflict do nothing;

  insert into public.job_personnel(job_id, organization_id, personnel_id, assigned_role)
  select result.id, source.organization_id, p.id, 'RPIC'
  from jsonb_array_elements(
    case when jsonb_typeof(source.proposal_personnel) = 'array'
      then source.proposal_personnel else '[]'::jsonb end
  ) with ordinality entries(item, ordinal)
  join public.personnel p on p.id::text = item->>'personnel_id'
    and p.organization_id = source.organization_id
  where item->>'proposed_role' = 'RPIC'
  order by ordinal limit 1
  on conflict do nothing;

  if not exists(select 1 from public.job_personnel where job_id = result.id and assigned_role = 'RPIC')
    and source.proposed_rpic_id is not null then
    insert into public.job_personnel(job_id, organization_id, personnel_id, assigned_role)
    select result.id, source.organization_id, p.id, 'RPIC'
    from public.personnel p
    where p.id = source.proposed_rpic_id and p.organization_id = source.organization_id
    on conflict do nothing;
  end if;

  insert into public.job_equipment(job_id, organization_id, equipment_id)
  select result.id, source.organization_id, e.id
  from jsonb_array_elements(
    case when jsonb_typeof(source.proposal_equipment) = 'array'
      then source.proposal_equipment else '[]'::jsonb end
  ) entries(item)
  join public.equipment e on e.id::text = item->>'equipment_id'
    and e.organization_id = source.organization_id
  on conflict do nothing;

  -- Site briefs run for the proposal carry over to the job, so the job keeps the brief its airspace answers came from.
  update public.site_intel_snapshots
  set job_id = result.id
  where proposal_id = source.id and job_id is null;

  update public.proposals
  set converted_to_job = true, converted_job_id = result.id, converted_at = now(),
      status = 'Accepted', updated_at = now()
  where id = source.id;
  return result;
end
$$;

revoke all on function public.convert_proposal_to_job(uuid) from public, anon;
grant execute on function public.convert_proposal_to_job(uuid) to authenticated;
