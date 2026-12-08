-- Quick safety reports for near misses, hazards, and safety concerns (Phase 1, docs/roadmap.md).
--
-- Reporting is deliberately low-friction: two required prompts, optional hazard categories,
-- an optional job link, and an optional anonymous submission. An anonymous report stores no
-- reporter identity anywhere in the row, so it cannot be traced back or followed up
-- individually. A named reporter can see the status of their own reports and the Safety
-- Manager's acknowledgment, which closes the feedback loop the UC CoE report calls for.
--
-- Accidents and incidents with injury or damage stay on job Safety Events, which carry the
-- Part 107 reportability assessment.
--
-- All writes go through the security-definer functions below; direct table writes are revoked.

create sequence if not exists public.safety_report_number_seq;

create table public.safety_reports (
  id uuid primary key default gen_random_uuid(),
  report_number bigint not null default nextval('public.safety_report_number_seq') unique,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  report_type text not null check (report_type in ('Near Miss', 'Hazard', 'Safety Concern')),
  what_happened text not null check (length(btrim(what_happened)) between 1 and 4000),
  what_we_should_know text not null check (length(btrim(what_we_should_know)) between 1 and 4000),
  hazard_categories text[] not null default '{}' check (hazard_categories <@ array[
    'Airspace or air traffic', 'Aircraft or equipment', 'Weather or environment', 'People or public',
    'Procedure or checklist', 'Communication', 'Fatigue or human factors', 'Wildlife', 'Site or obstacles', 'Other'
  ]::text[]),
  occurred_on date,
  job_id uuid references public.jobs(id) on delete set null,
  location_description text check (location_description is null or length(location_description) <= 500),
  is_anonymous boolean not null default false,
  reporter_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'New' check (status in ('New', 'Acknowledged', 'Investigating', 'Closed')),
  acknowledgment_message text,
  acknowledged_by uuid references auth.users(id) on delete set null,
  acknowledged_at timestamptz,
  closure_summary text,
  closed_by uuid references auth.users(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint safety_reports_anonymous_has_no_reporter check (not is_anonymous or reporter_user_id is null),
  constraint safety_reports_acknowledged_has_message check (
    status = 'New' or (nullif(btrim(coalesce(acknowledgment_message, '')), '') is not null and acknowledged_at is not null)
  ),
  constraint safety_reports_closed_has_summary check (
    status <> 'Closed' or (nullif(btrim(coalesce(closure_summary, '')), '') is not null and closed_at is not null)
  )
);

create index safety_reports_register_idx on public.safety_reports(organization_id, status, created_at desc);
create index safety_reports_reporter_idx on public.safety_reports(reporter_user_id, created_at desc) where reporter_user_id is not null;
create index safety_reports_job_idx on public.safety_reports(job_id) where job_id is not null;

comment on table public.safety_reports is
  'Low-friction near-miss, hazard, and safety-concern reports. Anonymous reports store no reporter identity.';
comment on column public.safety_reports.reporter_user_id is
  'Set only for named reports so the reporter can follow the report; always null when is_anonymous.';

alter table public.safety_reports enable row level security;

create policy "Reviewers and named reporters view safety reports" on public.safety_reports
  for select to authenticated
  using (
    organization_id = public.current_user_organization_id()
    and (reporter_user_id = auth.uid() or public.is_organization_safety_manager(organization_id))
  );

revoke all on public.safety_reports from anon, authenticated;
grant select on public.safety_reports to authenticated;
revoke all on sequence public.safety_report_number_seq from anon, authenticated;

create or replace function public.submit_safety_report(
  report_type_value text,
  what_happened_value text,
  what_we_should_know_value text,
  hazard_categories_value text[] default '{}',
  occurred_on_value date default null,
  related_job_id uuid default null,
  location_description_value text default null,
  submit_anonymously boolean default false
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  org_id uuid := public.current_user_organization_id();
  result public.safety_reports;
begin
  if auth.uid() is null or org_id is null then raise exception 'Join an organization before submitting a safety report.'; end if;
  if nullif(btrim(coalesce(what_happened_value, '')), '') is null then raise exception 'Describe what happened.'; end if;
  if nullif(btrim(coalesce(what_we_should_know_value, '')), '') is null then raise exception 'Describe what the team should know.'; end if;
  if occurred_on_value is not null and occurred_on_value > current_date + 1 then raise exception 'The date cannot be in the future.'; end if;
  if related_job_id is not null and not exists (select 1 from public.jobs where id = related_job_id and organization_id = org_id) then
    raise exception 'The job is not part of your organization.';
  end if;

  insert into public.safety_reports(
    organization_id, report_type, what_happened, what_we_should_know, hazard_categories, occurred_on,
    job_id, location_description, is_anonymous, reporter_user_id
  ) values (
    org_id, report_type_value, btrim(what_happened_value), btrim(what_we_should_know_value),
    coalesce((select array_agg(distinct category order by category) from unnest(hazard_categories_value) category), '{}'),
    occurred_on_value, related_job_id, nullif(btrim(coalesce(location_description_value, '')), ''),
    coalesce(submit_anonymously, false),
    case when coalesce(submit_anonymously, false) then null else auth.uid() end
  ) returning * into result;

  -- Only the confirmation details are returned, so an anonymous submission leaves nothing to follow.
  return jsonb_build_object('id', result.id, 'report_number', result.report_number, 'is_anonymous', result.is_anonymous);
end $$;

create or replace function public.acknowledge_safety_report(target_report_id uuid, message text)
returns public.safety_reports
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.safety_reports;
begin
  select * into result from public.safety_reports
  where id = target_report_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null or not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only a Safety Manager can acknowledge safety reports.';
  end if;
  if result.status <> 'New' then raise exception 'This report has already been acknowledged.'; end if;
  if nullif(btrim(coalesce(message, '')), '') is null then raise exception 'Write an acknowledgment for the reporter.'; end if;
  update public.safety_reports set status = 'Acknowledged', acknowledgment_message = btrim(message),
    acknowledged_by = auth.uid(), acknowledged_at = now(), updated_at = now()
  where id = target_report_id returning * into result;
  return result;
end $$;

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
  if nullif(btrim(coalesce(summary, '')), '') is null then raise exception 'Summarize what was done before closing the report.'; end if;
  update public.safety_reports set status = 'Closed', closure_summary = btrim(summary),
    closed_by = auth.uid(), closed_at = now(), updated_at = now()
  where id = target_report_id returning * into result;
  return result;
end $$;

revoke all on function public.submit_safety_report(text, text, text, text[], date, uuid, text, boolean) from public, anon;
revoke all on function public.acknowledge_safety_report(uuid, text) from public, anon;
revoke all on function public.close_safety_report(uuid, text) from public, anon;
grant execute on function public.submit_safety_report(text, text, text, text[], date, uuid, text, boolean) to authenticated;
grant execute on function public.acknowledge_safety_report(uuid, text) to authenticated;
grant execute on function public.close_safety_report(uuid, text) to authenticated;
