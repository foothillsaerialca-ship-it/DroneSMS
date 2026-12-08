-- Internal audit program and safety meetings (Phase 4, docs/roadmap.md).
--
-- Internal audits: a Safety Manager plans an audit of part of the SMS, records findings, and turns
-- every nonconformity into a corrective action. Each finding is a nonconformity, an observation,
-- or a good practice. An audit cannot be completed while any nonconformity has no open, complete,
-- or verified corrective action, so findings always reach the corrective-action register. Actions
-- can still be raised after completion, so a cancelled action can be replaced.
-- Corrective actions gain the source "Internal Audit", linked to the finding.
--
-- Safety meetings: any member who can work on jobs records a meeting (date, type, topics,
-- attendees, who led it, optional job). Records are voided with a reason, never deleted. The
-- organization sets how often regular safety meetings are due; the SMS page shows when the next
-- one is due.

-- Internal audits -----------------------------------------------------------------------------

create sequence if not exists public.internal_audit_number_seq;

-- Must match auditAreas in src/app/frontend/features/sms/lib/internal-audits.ts.
create or replace function public.valid_audit_areas(areas text[])
returns boolean language sql immutable set search_path = pg_catalog, public as $$
  select coalesce(areas, '{}'::text[]) <@ array[
    'Safety policy and objectives', 'Hazard analysis and risk controls', 'Flight operations and preflight',
    'Flight log and records', 'Training and qualifications', 'Equipment and maintenance',
    'Authorizations and insurance', 'Safety reporting and corrective actions', 'Management of change',
    'Safety promotion and meetings', 'Emergency response'
  ]::text[]
$$;

create table public.internal_audits (
  id uuid primary key default gen_random_uuid(),
  audit_number bigint not null default nextval('public.internal_audit_number_seq') unique,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  scope text check (scope is null or length(scope) <= 4000),
  areas text[] not null default '{}' check (public.valid_audit_areas(areas)),
  planned_on date not null,
  auditor_personnel_id uuid references public.personnel(id) on delete set null,
  status text not null default 'Planned' check (status in ('Planned', 'In Progress', 'Complete', 'Cancelled')),
  summary text check (summary is null or length(summary) <= 4000),
  completed_on date,
  completed_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  cancel_reason text,
  cancelled_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint internal_audits_complete_has_summary check (
    status <> 'Complete' or (nullif(btrim(coalesce(summary, '')), '') is not null and completed_on is not null and completed_at is not null)
  ),
  constraint internal_audits_cancel_reason check (
    status <> 'Cancelled' or (nullif(btrim(coalesce(cancel_reason, '')), '') is not null and cancelled_at is not null)
  )
);

create table public.internal_audit_findings (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.internal_audits(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  finding_type text not null check (finding_type in ('Nonconformity', 'Observation', 'Good practice')),
  area text not null check (public.valid_audit_areas(array[area])),
  description text not null check (length(btrim(description)) between 1 and 4000),
  recorded_by uuid references auth.users(id) on delete set null,
  -- clock_timestamp keeps findings recorded in one transaction in order.
  created_at timestamptz not null default clock_timestamp()
);

create index internal_audits_org_idx on public.internal_audits(organization_id, planned_on);
create index internal_audit_findings_audit_idx on public.internal_audit_findings(audit_id, created_at);

alter table public.corrective_actions
  add column audit_finding_id uuid references public.internal_audit_findings(id) on delete restrict;
alter table public.corrective_actions drop constraint corrective_actions_source_type_check;
alter table public.corrective_actions add constraint corrective_actions_source_type_check
  check (source_type in ('Safety Report', 'Safety Event', 'Safety Assurance Review', 'Internal Audit', 'Other'));
alter table public.corrective_actions drop constraint corrective_actions_source_matches;
alter table public.corrective_actions add constraint corrective_actions_source_matches check (
  (source_type = 'Safety Report') = (safety_report_id is not null)
  and (source_type = 'Safety Event') = (safety_event_id is not null)
  and (source_type = 'Safety Assurance Review') = (assurance_review_id is not null)
  and (source_type = 'Internal Audit') = (audit_finding_id is not null)
);
create index corrective_actions_audit_finding_idx on public.corrective_actions(audit_finding_id) where audit_finding_id is not null;

-- Safety meetings -----------------------------------------------------------------------------

alter table public.organizations
  add column safety_meeting_interval_days integer check (safety_meeting_interval_days is null or safety_meeting_interval_days between 7 and 366);

create table public.safety_meetings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  held_on date not null,
  -- Must match meetingTypes in src/app/frontend/features/sms/lib/safety-meetings.ts.
  meeting_type text not null check (meeting_type in ('Regular safety meeting', 'Job safety briefing', 'Post-event review', 'Training session')),
  topics text not null check (length(btrim(topics)) between 1 and 2000),
  notes text check (notes is null or length(notes) <= 4000),
  led_by_personnel_id uuid references public.personnel(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  recorded_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  void_reason text,
  constraint safety_meetings_void_reason check (voided_at is null or nullif(btrim(coalesce(void_reason, '')), '') is not null)
);

create table public.safety_meeting_attendees (
  meeting_id uuid not null references public.safety_meetings(id) on delete cascade,
  personnel_id uuid not null references public.personnel(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  primary key (meeting_id, personnel_id)
);

create index safety_meetings_org_idx on public.safety_meetings(organization_id, held_on desc) where voided_at is null;
create index safety_meeting_attendees_personnel_idx on public.safety_meeting_attendees(personnel_id);

do $$
declare t text;
begin
  foreach t in array array['internal_audits', 'internal_audit_findings', 'safety_meetings', 'safety_meeting_attendees'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "Members view organization rows" on public.%I for select to authenticated using (organization_id = public.current_user_organization_id())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
revoke all on sequence public.internal_audit_number_seq from anon, authenticated;

-- Audit functions -----------------------------------------------------------------------------

-- Creates (target_audit_id null) or edits a planned or in-progress audit.
create or replace function public.save_internal_audit(
  target_audit_id uuid,
  title_value text,
  planned_on_value date,
  areas_value text[] default '{}',
  scope_value text default null,
  auditor_personnel_id_value uuid default null
) returns public.internal_audits
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.internal_audits;
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can manage internal audits.';
  end if;
  if nullif(btrim(coalesce(title_value, '')), '') is null then raise exception 'Name the audit.'; end if;
  if planned_on_value is null then raise exception 'Choose the audit date.'; end if;
  if not public.valid_audit_areas(areas_value) then raise exception 'Choose audit areas from the list.'; end if;
  if auditor_personnel_id_value is not null and not exists (
    select 1 from public.personnel where id = auditor_personnel_id_value and organization_id = org and status = 'Active'
  ) then raise exception 'Choose the auditor from your active personnel.'; end if;

  if target_audit_id is null then
    insert into public.internal_audits(organization_id, title, scope, areas, planned_on, auditor_personnel_id, created_by)
    values (org, btrim(title_value), nullif(btrim(coalesce(scope_value, '')), ''),
      coalesce((select array_agg(distinct a order by a) from unnest(areas_value) a), '{}'),
      planned_on_value, auditor_personnel_id_value, auth.uid())
    returning * into result;
  else
    update public.internal_audits set
      title = btrim(title_value), scope = nullif(btrim(coalesce(scope_value, '')), ''),
      areas = coalesce((select array_agg(distinct a order by a) from unnest(areas_value) a), '{}'),
      planned_on = planned_on_value, auditor_personnel_id = auditor_personnel_id_value, updated_at = now()
    where id = target_audit_id and organization_id = org and status in ('Planned', 'In Progress')
    returning * into result;
    if result.id is null then raise exception 'Only a planned or in-progress audit in your organization can be edited.'; end if;
  end if;
  return result;
end $$;

-- Locks an open audit of the caller's organization for a Safety Manager, or raises.
create or replace function public.lock_open_internal_audit(target_audit_id uuid)
returns public.internal_audits
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.internal_audits;
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can manage internal audits.';
  end if;
  select * into result from public.internal_audits where id = target_audit_id and organization_id = org for update;
  if result.id is null then raise exception 'Internal audit not found.'; end if;
  if result.status not in ('Planned', 'In Progress') then raise exception 'This audit is already %.', lower(result.status); end if;
  return result;
end $$;
revoke all on function public.lock_open_internal_audit(uuid) from public, anon, authenticated;

create or replace function public.record_audit_finding(
  target_audit_id uuid,
  finding_type_value text,
  area_value text,
  description_value text
) returns public.internal_audit_findings
language plpgsql security definer set search_path = pg_catalog, public as $$
declare audit public.internal_audits; result public.internal_audit_findings;
begin
  audit := public.lock_open_internal_audit(target_audit_id);
  if nullif(btrim(coalesce(description_value, '')), '') is null then raise exception 'Describe the finding.'; end if;
  if area_value is null or not public.valid_audit_areas(array[area_value]) then raise exception 'Choose the area from the list.'; end if;
  insert into public.internal_audit_findings(audit_id, organization_id, finding_type, area, description, recorded_by)
  values (audit.id, audit.organization_id, finding_type_value, area_value, btrim(description_value), auth.uid())
  returning * into result;
  if audit.status = 'Planned' then
    update public.internal_audits set status = 'In Progress', updated_at = now() where id = audit.id;
  end if;
  return result;
end $$;

-- Turns a finding into a corrective action with the source "Internal Audit". Allowed on open and completed audits.
create or replace function public.raise_audit_finding_action(
  target_finding_id uuid,
  title_value text,
  action_type_value text,
  description_value text default null,
  owner_personnel_id_value uuid default null,
  due_date_value date default null
) returns public.corrective_actions
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  finding public.internal_audit_findings;
  result public.corrective_actions;
begin
  select * into finding from public.internal_audit_findings
  where id = target_finding_id and organization_id = public.current_user_organization_id();
  if finding.id is null then raise exception 'Audit finding not found.'; end if;
  if not public.is_organization_safety_manager(finding.organization_id) then
    raise exception 'Only a Safety Manager can manage internal audits.';
  end if;
  -- Completed audits still take actions, so a cancelled action can be replaced and a nonconformity is never left uncovered.
  if exists (select 1 from public.internal_audits where id = finding.audit_id and status = 'Cancelled') then
    raise exception 'This audit is cancelled.';
  end if;
  if finding.finding_type = 'Good practice' then raise exception 'A good practice does not need a corrective action.'; end if;
  if nullif(btrim(coalesce(title_value, '')), '') is null then raise exception 'Describe the corrective action.'; end if;
  if owner_personnel_id_value is not null and not exists (
    select 1 from public.personnel where id = owner_personnel_id_value and organization_id = finding.organization_id and archived_at is null
  ) then raise exception 'Choose an owner from your active personnel.'; end if;

  insert into public.corrective_actions(
    organization_id, source_type, audit_finding_id, title, description, action_type, owner_personnel_id, due_date, created_by
  ) values (
    finding.organization_id, 'Internal Audit', finding.id, btrim(title_value), nullif(btrim(coalesce(description_value, '')), ''),
    action_type_value, owner_personnel_id_value, due_date_value, auth.uid()
  ) returning * into result;
  perform public.log_corrective_action_activity(result, 'Created', null);
  return result;
end $$;

create or replace function public.complete_internal_audit(target_audit_id uuid, summary_value text, completed_on_value date default current_date)
returns public.internal_audits
language plpgsql security definer set search_path = pg_catalog, public as $$
declare audit public.internal_audits; result public.internal_audits;
begin
  audit := public.lock_open_internal_audit(target_audit_id);
  if nullif(btrim(coalesce(summary_value, '')), '') is null then raise exception 'Summarize the audit results.'; end if;
  if completed_on_value is null or completed_on_value > current_date + 1 then raise exception 'The completion date cannot be in the future.'; end if;
  if exists (
    select 1 from public.internal_audit_findings f
    where f.audit_id = audit.id and f.finding_type = 'Nonconformity'
      and not exists (select 1 from public.corrective_actions ca where ca.audit_finding_id = f.id and ca.status <> 'Cancelled')
  ) then
    raise exception 'Every nonconformity needs a corrective action before the audit can be completed.';
  end if;
  update public.internal_audits set status = 'Complete', summary = btrim(summary_value), completed_on = completed_on_value,
    completed_by = auth.uid(), completed_at = now(), updated_at = now()
  where id = audit.id returning * into result;
  return result;
end $$;

create or replace function public.cancel_internal_audit(target_audit_id uuid, reason text)
returns public.internal_audits
language plpgsql security definer set search_path = pg_catalog, public as $$
declare audit public.internal_audits; result public.internal_audits;
begin
  audit := public.lock_open_internal_audit(target_audit_id);
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Say why the audit is cancelled.'; end if;
  if exists (select 1 from public.internal_audit_findings where audit_id = audit.id) then
    raise exception 'This audit has findings. Complete it instead of cancelling it.';
  end if;
  update public.internal_audits set status = 'Cancelled', cancel_reason = btrim(reason), cancelled_by = auth.uid(),
    cancelled_at = now(), updated_at = now()
  where id = audit.id returning * into result;
  return result;
end $$;

-- Safety meeting functions --------------------------------------------------------------------

create or replace function public.record_safety_meeting(
  held_on_value date,
  meeting_type_value text,
  topics_value text,
  attendee_ids uuid[],
  notes_value text default null,
  led_by_personnel_id_value uuid default null,
  related_job_id uuid default null
) returns public.safety_meetings
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.safety_meetings;
begin
  if org is null or not (
    public.has_organization_role(org, array['owner','admin','safety_manager','operator']::text[])
    or public.is_organization_safety_manager(org)
  ) then
    raise exception 'Only an owner, admin, Safety Manager, or operator can record safety meetings.';
  end if;
  if held_on_value is null or held_on_value > current_date + 1 then raise exception 'The meeting date cannot be in the future.'; end if;
  if nullif(btrim(coalesce(topics_value, '')), '') is null then raise exception 'List the topics covered.'; end if;
  if coalesce(cardinality(attendee_ids), 0) = 0 then raise exception 'Record who attended.'; end if;
  if exists (
    select 1 from unnest(attendee_ids) a(id)
    where not exists (select 1 from public.personnel p where p.id = a.id and p.organization_id = org)
  ) then raise exception 'Attendees must be personnel in your organization.'; end if;
  if led_by_personnel_id_value is not null and not exists (
    select 1 from public.personnel where id = led_by_personnel_id_value and organization_id = org
  ) then raise exception 'The meeting lead must be personnel in your organization.'; end if;
  if related_job_id is not null and not exists (select 1 from public.jobs where id = related_job_id and organization_id = org) then
    raise exception 'The job is not part of your organization.';
  end if;

  insert into public.safety_meetings(organization_id, held_on, meeting_type, topics, notes, led_by_personnel_id, job_id, recorded_by)
  values (org, held_on_value, meeting_type_value, btrim(topics_value), nullif(btrim(coalesce(notes_value, '')), ''),
    led_by_personnel_id_value, related_job_id, auth.uid())
  returning * into result;
  insert into public.safety_meeting_attendees(meeting_id, personnel_id, organization_id)
  select distinct result.id, a.id, org from unnest(attendee_ids) a(id);
  return result;
end $$;

-- The recorder or a Safety Manager voids a meeting record entered in error.
create or replace function public.void_safety_meeting(target_meeting_id uuid, reason text)
returns public.safety_meetings
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.safety_meetings;
begin
  select * into result from public.safety_meetings where id = target_meeting_id and organization_id = org for update;
  if result.id is null then raise exception 'Safety meeting not found.'; end if;
  if result.recorded_by is distinct from auth.uid() and not public.is_organization_safety_manager(org) then
    raise exception 'Only the person who recorded the meeting or a Safety Manager can void it.';
  end if;
  if result.voided_at is not null then raise exception 'This meeting record is already voided.'; end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Say why the record is being voided.'; end if;
  update public.safety_meetings set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(reason)
  where id = result.id returning * into result;
  return result;
end $$;

create or replace function public.set_safety_meeting_interval(interval_days integer default null)
returns integer
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id();
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can set the safety meeting schedule.';
  end if;
  if interval_days is not null and interval_days not between 7 and 366 then
    raise exception 'Choose an interval between 7 and 366 days.';
  end if;
  update public.organizations set safety_meeting_interval_days = interval_days, updated_at = now() where id = org;
  return interval_days;
end $$;

revoke all on function public.save_internal_audit(uuid, text, date, text[], text, uuid) from public, anon;
revoke all on function public.record_audit_finding(uuid, text, text, text) from public, anon;
revoke all on function public.raise_audit_finding_action(uuid, text, text, text, uuid, date) from public, anon;
revoke all on function public.complete_internal_audit(uuid, text, date) from public, anon;
revoke all on function public.cancel_internal_audit(uuid, text) from public, anon;
revoke all on function public.record_safety_meeting(date, text, text, uuid[], text, uuid, uuid) from public, anon;
revoke all on function public.void_safety_meeting(uuid, text) from public, anon;
revoke all on function public.set_safety_meeting_interval(integer) from public, anon;
grant execute on function public.save_internal_audit(uuid, text, date, text[], text, uuid) to authenticated;
grant execute on function public.record_audit_finding(uuid, text, text, text) to authenticated;
grant execute on function public.raise_audit_finding_action(uuid, text, text, text, uuid, date) to authenticated;
grant execute on function public.complete_internal_audit(uuid, text, date) to authenticated;
grant execute on function public.cancel_internal_audit(uuid, text) to authenticated;
grant execute on function public.record_safety_meeting(date, text, text, uuid[], text, uuid, uuid) to authenticated;
grant execute on function public.void_safety_meeting(uuid, text) to authenticated;
grant execute on function public.set_safety_meeting_interval(integer) to authenticated;
