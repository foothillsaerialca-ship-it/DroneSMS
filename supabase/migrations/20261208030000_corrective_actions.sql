-- Investigation findings and corrective actions (Phase 1, docs/roadmap.md).
--
-- A corrective action is a tracked commitment that comes out of a safety report, a safety event
-- review, or a Safety Assurance review: what will change, who owns it, and when it is due. The
-- owner (or a Safety Manager) records progress and completion evidence; a Safety Manager then
-- verifies that the action was effective, or sends it back. Every step is logged.
--
-- Investigations record a root cause and contributing factors on the safety report or on the
-- safety event review (hazard_library_reviews). A safety report cannot be closed while any of
-- its corrective actions is still open or awaiting verification.
--
-- All writes go through the security-definer functions below; direct table writes are revoked.

-- Must match contributingFactorOptions in src/app/frontend/features/sms/lib/corrective-actions.ts.
create or replace function public.valid_contributing_factors(factors text[])
returns boolean language sql immutable set search_path = pg_catalog, public as $$
  select coalesce(factors, '{}'::text[]) <@ array[
    'Human factors', 'Training or experience', 'Procedure or checklist', 'Equipment or maintenance',
    'Weather or environment', 'Airspace or traffic', 'Communication', 'Planning or site assessment',
    'Supervision or workload', 'Organizational'
  ]::text[]
$$;

alter table public.safety_reports
  add column root_cause text check (root_cause is null or length(root_cause) <= 4000),
  add column contributing_factors text[] not null default '{}' check (public.valid_contributing_factors(contributing_factors)),
  add column investigated_by uuid references auth.users(id) on delete set null,
  add column investigated_at timestamptz;

alter table public.hazard_library_reviews
  add column root_cause text check (root_cause is null or length(root_cause) <= 4000),
  add column contributing_factors text[] not null default '{}' check (public.valid_contributing_factors(contributing_factors));

create sequence if not exists public.corrective_action_number_seq;

create table public.corrective_actions (
  id uuid primary key default gen_random_uuid(),
  action_number bigint not null default nextval('public.corrective_action_number_seq') unique,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  source_type text not null check (source_type in ('Safety Report', 'Safety Event', 'Safety Assurance Review', 'Other')),
  safety_report_id uuid references public.safety_reports(id) on delete restrict,
  safety_event_id uuid references public.job_safety_events(id) on delete restrict,
  assurance_review_id uuid references public.safety_assurance_reviews(id) on delete restrict,
  job_id uuid references public.jobs(id) on delete set null,
  title text not null check (length(btrim(title)) between 1 and 200),
  description text check (description is null or length(description) <= 4000),
  action_type text not null check (action_type in (
    'Procedure or checklist change', 'Training', 'Equipment or maintenance', 'Communication',
    'Site or operational control', 'Other'
  )),
  owner_personnel_id uuid references public.personnel(id) on delete set null,
  due_date date,
  status text not null default 'Open' check (status in ('Open', 'In Progress', 'Complete', 'Verified', 'Cancelled')),
  completion_notes text,
  completed_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  verification_notes text,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  cancellation_reason text,
  cancelled_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint corrective_actions_source_matches check (
    (source_type = 'Safety Report') = (safety_report_id is not null)
    and (source_type = 'Safety Event') = (safety_event_id is not null)
    and (source_type = 'Safety Assurance Review') = (assurance_review_id is not null)
  ),
  constraint corrective_actions_completed_has_evidence check (
    status not in ('Complete', 'Verified')
    or (nullif(btrim(coalesce(completion_notes, '')), '') is not null and completed_at is not null)
  ),
  constraint corrective_actions_verified_has_notes check (
    status <> 'Verified' or (nullif(btrim(coalesce(verification_notes, '')), '') is not null and verified_at is not null)
  ),
  constraint corrective_actions_cancelled_has_reason check (
    status <> 'Cancelled' or (nullif(btrim(coalesce(cancellation_reason, '')), '') is not null and cancelled_at is not null)
  )
);

create index corrective_actions_register_idx on public.corrective_actions(organization_id, status, due_date);
create index corrective_actions_report_idx on public.corrective_actions(safety_report_id) where safety_report_id is not null;
create index corrective_actions_event_idx on public.corrective_actions(safety_event_id) where safety_event_id is not null;
create index corrective_actions_assurance_idx on public.corrective_actions(assurance_review_id) where assurance_review_id is not null;
create index corrective_actions_owner_idx on public.corrective_actions(owner_personnel_id) where owner_personnel_id is not null;

comment on table public.corrective_actions is
  'Tracked corrective actions from safety reports, safety event reviews, and Safety Assurance reviews, with completion evidence and Safety Manager verification.';

create table public.corrective_action_activity (
  id uuid primary key default gen_random_uuid(),
  corrective_action_id uuid not null references public.corrective_actions(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  activity text not null check (activity in ('Created', 'Started', 'Completed', 'Verified', 'Returned', 'Cancelled')),
  note text,
  actor_user_id uuid references auth.users(id) on delete set null,
  -- clock_timestamp keeps steps taken in one transaction in order.
  created_at timestamptz not null default clock_timestamp()
);

create index corrective_action_activity_action_idx on public.corrective_action_activity(corrective_action_id, created_at);

alter table public.corrective_actions enable row level security;
alter table public.corrective_action_activity enable row level security;

-- Every member can see the organization's corrective actions: owners need to find theirs, and
-- the register is part of the SMS record. Action text is written by reviewers, so it does not
-- expose an anonymous reporter.
create policy "Members view organization corrective actions" on public.corrective_actions
  for select to authenticated using (organization_id = public.current_user_organization_id());
create policy "Members view organization corrective action activity" on public.corrective_action_activity
  for select to authenticated using (organization_id = public.current_user_organization_id());

revoke all on public.corrective_actions, public.corrective_action_activity from anon, authenticated;
grant select on public.corrective_actions, public.corrective_action_activity to authenticated;
revoke all on sequence public.corrective_action_number_seq from anon, authenticated;

create or replace function public.log_corrective_action_activity(target public.corrective_actions, activity_value text, note_value text)
returns void language sql security definer set search_path = pg_catalog, public as $$
  insert into public.corrective_action_activity(corrective_action_id, organization_id, activity, note, actor_user_id)
  values (target.id, target.organization_id, activity_value, nullif(btrim(coalesce(note_value, '')), ''), auth.uid())
$$;
revoke all on function public.log_corrective_action_activity(public.corrective_actions, text, text) from public, anon, authenticated;

create or replace function public.record_safety_report_investigation(
  target_report_id uuid,
  root_cause_value text default null,
  contributing_factors_value text[] default '{}'
) returns public.safety_reports
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.safety_reports;
begin
  select * into result from public.safety_reports
  where id = target_report_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can record an investigation.';
  end if;
  if result.status = 'New' then raise exception 'Acknowledge the report before investigating it.'; end if;
  if result.status = 'Closed' then raise exception 'This report is closed.'; end if;
  if not public.valid_contributing_factors(contributing_factors_value) then raise exception 'Choose contributing factors from the list.'; end if;
  update public.safety_reports set
    status = 'Investigating',
    root_cause = nullif(btrim(coalesce(root_cause_value, '')), ''),
    contributing_factors = coalesce((select array_agg(distinct factor order by factor) from unnest(contributing_factors_value) factor), '{}'),
    investigated_by = auth.uid(), investigated_at = now(), updated_at = now()
  where id = target_report_id returning * into result;
  return result;
end $$;

create or replace function public.create_corrective_action(
  source_type_value text,
  title_value text,
  action_type_value text,
  source_record_id uuid default null,
  description_value text default null,
  owner_personnel_id_value uuid default null,
  due_date_value date default null
) returns public.corrective_actions
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  org_id uuid := public.current_user_organization_id();
  source_job uuid;
  report public.safety_reports;
  result public.corrective_actions;
begin
  if org_id is null or not public.is_organization_safety_manager(org_id) then
    raise exception 'Only a Safety Manager can create corrective actions.';
  end if;
  if nullif(btrim(coalesce(title_value, '')), '') is null then raise exception 'Describe the corrective action.'; end if;
  if owner_personnel_id_value is not null and not exists (
    select 1 from public.personnel where id = owner_personnel_id_value and organization_id = org_id and archived_at is null
  ) then raise exception 'Choose an owner from your active personnel.'; end if;

  if source_type_value = 'Safety Report' then
    select * into report from public.safety_reports where id = source_record_id and organization_id = org_id for update;
    if report.id is null then raise exception 'The safety report is not part of your organization.'; end if;
    if report.status = 'New' then raise exception 'Acknowledge the report before adding corrective actions.'; end if;
    if report.status = 'Closed' then raise exception 'This report is closed.'; end if;
    source_job := report.job_id;
  elsif source_type_value = 'Safety Event' then
    select job_id into source_job from public.job_safety_events where id = source_record_id and organization_id = org_id;
    if not found then raise exception 'The safety event is not part of your organization.'; end if;
  elsif source_type_value = 'Safety Assurance Review' then
    select job_id into source_job from public.safety_assurance_reviews where id = source_record_id and organization_id = org_id;
    if not found then raise exception 'The Safety Assurance review is not part of your organization.'; end if;
  elsif source_type_value = 'Other' then
    if source_record_id is not null then raise exception 'An action from another source has no linked record.'; end if;
  else
    raise exception 'Choose where this corrective action came from.';
  end if;

  insert into public.corrective_actions(
    organization_id, source_type, safety_report_id, safety_event_id, assurance_review_id, job_id,
    title, description, action_type, owner_personnel_id, due_date, created_by
  ) values (
    org_id, source_type_value,
    case when source_type_value = 'Safety Report' then source_record_id end,
    case when source_type_value = 'Safety Event' then source_record_id end,
    case when source_type_value = 'Safety Assurance Review' then source_record_id end,
    source_job, btrim(title_value), nullif(btrim(coalesce(description_value, '')), ''), action_type_value,
    owner_personnel_id_value, due_date_value, auth.uid()
  ) returning * into result;

  -- An action on an acknowledged report means it is now being worked.
  if report.id is not null and report.status = 'Acknowledged' then
    update public.safety_reports set status = 'Investigating', updated_at = now() where id = report.id;
  end if;

  perform public.log_corrective_action_activity(result, 'Created', null);
  return result;
end $$;

-- The owner or a Safety Manager moves an action to In Progress or Complete. Completion needs evidence.
create or replace function public.update_corrective_action_progress(target_action_id uuid, new_status text, notes text default null)
returns public.corrective_actions
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  result public.corrective_actions;
  is_owner boolean;
begin
  select * into result from public.corrective_actions
  where id = target_action_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Corrective action not found.'; end if;
  is_owner := exists (select 1 from public.personnel where id = result.owner_personnel_id and user_id = auth.uid());
  if not is_owner and not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only the action owner or a Safety Manager can update this corrective action.';
  end if;
  if result.status not in ('Open', 'In Progress') then raise exception 'This corrective action is already %.', lower(result.status); end if;

  if new_status = 'In Progress' then
    if result.status = 'In Progress' then raise exception 'This corrective action is already in progress.'; end if;
    update public.corrective_actions set status = 'In Progress', updated_at = now()
    where id = target_action_id returning * into result;
    perform public.log_corrective_action_activity(result, 'Started', notes);
  elsif new_status = 'Complete' then
    if nullif(btrim(coalesce(notes, '')), '') is null then raise exception 'Describe what was done as completion evidence.'; end if;
    update public.corrective_actions set status = 'Complete', completion_notes = btrim(notes),
      completed_by = auth.uid(), completed_at = now(), updated_at = now()
    where id = target_action_id returning * into result;
    perform public.log_corrective_action_activity(result, 'Completed', notes);
  else
    raise exception 'Choose In Progress or Complete.';
  end if;
  return result;
end $$;

-- A Safety Manager confirms a completed action worked, or returns it to In Progress.
create or replace function public.verify_corrective_action(target_action_id uuid, effective boolean, notes text)
returns public.corrective_actions
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.corrective_actions;
begin
  select * into result from public.corrective_actions
  where id = target_action_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can verify corrective actions.';
  end if;
  if result.status <> 'Complete' then raise exception 'Only a completed corrective action can be verified.'; end if;
  if nullif(btrim(coalesce(notes, '')), '') is null then raise exception 'Explain how effectiveness was checked.'; end if;
  if effective then
    update public.corrective_actions set status = 'Verified', verification_notes = btrim(notes),
      verified_by = auth.uid(), verified_at = now(), updated_at = now()
    where id = target_action_id returning * into result;
    perform public.log_corrective_action_activity(result, 'Verified', notes);
  else
    update public.corrective_actions set status = 'In Progress', completion_notes = null,
      completed_by = null, completed_at = null, updated_at = now()
    where id = target_action_id returning * into result;
    perform public.log_corrective_action_activity(result, 'Returned', notes);
  end if;
  return result;
end $$;

create or replace function public.cancel_corrective_action(target_action_id uuid, reason text)
returns public.corrective_actions
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.corrective_actions;
begin
  select * into result from public.corrective_actions
  where id = target_action_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can cancel corrective actions.';
  end if;
  if result.status in ('Verified', 'Cancelled') then raise exception 'This corrective action is already %.', lower(result.status); end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Give a reason for cancelling.'; end if;
  update public.corrective_actions set status = 'Cancelled', cancellation_reason = btrim(reason),
    cancelled_by = auth.uid(), cancelled_at = now(), updated_at = now()
  where id = target_action_id returning * into result;
  perform public.log_corrective_action_activity(result, 'Cancelled', reason);
  return result;
end $$;

-- Closing a report now also requires every corrective action on it to be verified or cancelled.
create or replace function public.close_safety_report(target_report_id uuid, summary text)
returns public.safety_reports
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.safety_reports;
begin
  select * into result from public.safety_reports
  where id = target_report_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can close safety reports.';
  end if;
  if result.status = 'New' then raise exception 'Acknowledge the report before closing it.'; end if;
  if result.status = 'Closed' then raise exception 'This report is already closed.'; end if;
  if exists (
    select 1 from public.corrective_actions
    where safety_report_id = target_report_id and status not in ('Verified', 'Cancelled')
  ) then raise exception 'Verify or cancel every corrective action before closing the report.'; end if;
  if nullif(btrim(coalesce(summary, '')), '') is null then raise exception 'Summarize what was done before closing the report.'; end if;
  update public.safety_reports set status = 'Closed', closure_summary = btrim(summary),
    closed_by = auth.uid(), closed_at = now(), updated_at = now()
  where id = target_report_id returning * into result;
  return result;
end $$;

revoke all on function public.valid_contributing_factors(text[]) from public, anon;
grant execute on function public.valid_contributing_factors(text[]) to authenticated;
revoke all on function public.record_safety_report_investigation(uuid, text, text[]) from public, anon;
revoke all on function public.create_corrective_action(text, text, text, uuid, text, uuid, date) from public, anon;
revoke all on function public.update_corrective_action_progress(uuid, text, text) from public, anon;
revoke all on function public.verify_corrective_action(uuid, boolean, text) from public, anon;
revoke all on function public.cancel_corrective_action(uuid, text) from public, anon;
revoke all on function public.close_safety_report(uuid, text) from public, anon;
grant execute on function public.record_safety_report_investigation(uuid, text, text[]) to authenticated;
grant execute on function public.create_corrective_action(text, text, text, uuid, text, uuid, date) to authenticated;
grant execute on function public.update_corrective_action_progress(uuid, text, text) to authenticated;
grant execute on function public.verify_corrective_action(uuid, boolean, text) to authenticated;
grant execute on function public.cancel_corrective_action(uuid, text) to authenticated;
grant execute on function public.close_safety_report(uuid, text) to authenticated;
