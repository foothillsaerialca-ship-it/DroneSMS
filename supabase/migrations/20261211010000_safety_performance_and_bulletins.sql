-- Safety objectives, safety performance indicators, and quarterly safety bulletins (Phase 4, docs/roadmap.md).
--
-- Safety objectives are measurable targets set by a Safety Manager, each tied to one safety
-- performance indicator (SPI) that DroneSMS calculates from records already in the system: flight
-- hours from the flight log, safety events, safety reports, and corrective actions.
--
-- safety_performance_data returns the counts behind the indicators for a date range, grouped by
-- job and aircraft, so the application can show rates per 100 flight hours overall, by aircraft,
-- and by service type. It returns counts only: no report text, reporter, or person.
--
-- A quarterly safety bulletin shares what the organization learned, without saying who reported
-- what. It is built on the server from reports closed and corrective actions completed in the
-- quarter. It uses the Safety Manager's closure summary (or a rewritten lesson), never the
-- reporter's own words, and leaves out names, jobs, locations, and exact dates.
--
-- Uniform questions: safety events gain the same hazard categories as safety reports, so the
-- two can be trended together (docs/documentation.md, "Form question review").

-- Must match safetyReportCategories in src/app/frontend/features/sms/lib/safety-reports.ts and the
-- safety_reports.hazard_categories check.
create or replace function public.valid_hazard_categories(categories text[])
returns boolean language sql immutable set search_path = pg_catalog, public as $$
  select coalesce(categories, '{}'::text[]) <@ array[
    'Airspace or air traffic', 'Aircraft or equipment', 'Weather or environment', 'People or public',
    'Procedure or checklist', 'Communication', 'Fatigue or human factors', 'Wildlife', 'Site or obstacles', 'Other'
  ]::text[]
$$;

alter table public.job_safety_events
  add column hazard_categories text[] not null default '{}' check (public.valid_hazard_categories(hazard_categories));

-- Safety objectives ---------------------------------------------------------------------------

create table public.safety_objectives (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  description text check (description is null or length(description) <= 2000),
  -- Must match objectiveIndicators in src/app/frontend/features/sms/lib/safety-performance.ts.
  indicator text not null check (indicator in (
    'Safety events per 100 flight hours', 'Near misses per 100 flight hours', 'Flight anomalies per 100 flight hours',
    'Safety reports submitted', 'Overdue corrective actions', 'Corrective actions completed on time (%)'
  )),
  comparison text not null check (comparison in ('At most', 'At least')),
  target_value numeric(10,2) not null check (target_value >= 0),
  review_period text not null check (review_period in ('Quarter', 'Year')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  retired_at timestamptz,
  retired_by uuid references auth.users(id) on delete set null,
  constraint safety_objectives_percent check (indicator <> 'Corrective actions completed on time (%)' or target_value <= 100)
);

create index safety_objectives_org_idx on public.safety_objectives(organization_id) where retired_at is null;

-- Safety bulletins ----------------------------------------------------------------------------

create table public.safety_bulletins (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  period_start date not null check (extract(day from period_start) = 1 and extract(month from period_start) in (1, 4, 7, 10)),
  period_end date not null,
  title text not null check (length(btrim(title)) between 1 and 200),
  introduction text check (introduction is null or length(introduction) <= 4000),
  -- De-identified snapshot: totals, lessons, and improvements. Built by publish_safety_bulletin.
  content jsonb not null,
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  withdrawn_by uuid references auth.users(id) on delete set null,
  withdraw_reason text,
  constraint safety_bulletins_quarter check (period_end = (period_start + interval '3 months' - interval '1 day')::date),
  constraint safety_bulletins_withdraw_reason check (
    withdrawn_at is null or nullif(btrim(coalesce(withdraw_reason, '')), '') is not null
  )
);

create unique index safety_bulletins_one_per_quarter on public.safety_bulletins(organization_id, period_start) where withdrawn_at is null;

do $$
declare t text;
begin
  foreach t in array array['safety_objectives', 'safety_bulletins'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "Members view organization rows" on public.%I for select to authenticated using (organization_id = public.current_user_organization_id())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

create or replace function public.save_safety_objective(
  target_objective_id uuid,
  title_value text,
  indicator_value text,
  comparison_value text,
  target_value_value numeric,
  review_period_value text,
  description_value text default null
) returns public.safety_objectives
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.safety_objectives;
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can set safety objectives.';
  end if;
  if nullif(btrim(coalesce(title_value, '')), '') is null then raise exception 'Name the safety objective.'; end if;
  if target_value_value is null or target_value_value < 0 then raise exception 'Enter a target of zero or more.'; end if;

  if target_objective_id is null then
    insert into public.safety_objectives(organization_id, title, description, indicator, comparison, target_value, review_period, created_by, updated_by)
    values (org, btrim(title_value), nullif(btrim(coalesce(description_value, '')), ''), indicator_value, comparison_value,
      target_value_value, review_period_value, auth.uid(), auth.uid())
    returning * into result;
  else
    update public.safety_objectives set
      title = btrim(title_value), description = nullif(btrim(coalesce(description_value, '')), ''),
      indicator = indicator_value, comparison = comparison_value, target_value = target_value_value,
      review_period = review_period_value, updated_by = auth.uid(), updated_at = now()
    where id = target_objective_id and organization_id = org and retired_at is null
    returning * into result;
    if result.id is null then raise exception 'Safety objective not found.'; end if;
  end if;
  return result;
end $$;

create or replace function public.retire_safety_objective(target_objective_id uuid)
returns public.safety_objectives
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.safety_objectives;
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can set safety objectives.';
  end if;
  update public.safety_objectives set retired_at = now(), retired_by = auth.uid(), updated_at = now()
  where id = target_objective_id and organization_id = org and retired_at is null
  returning * into result;
  if result.id is null then raise exception 'Safety objective not found.'; end if;
  return result;
end $$;

-- Counts behind the safety performance indicators for [period_start, period_end], for any member.
-- Flights count by takeoff date, events and near misses by occurrence date, and reports submitted
-- by submission date. Dates are UTC calendar dates.
create or replace function public.safety_performance_data(period_start date, period_end date)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result jsonb;
begin
  if org is null then raise exception 'Join an organization to see safety performance.'; end if;
  if period_start is null or period_end is null or period_end < period_start then
    raise exception 'Choose a valid date range.';
  end if;

  with flight_rows as (
    select f.job_id, j.service_type, f.aircraft_equipment_id as aircraft_id, e.name as aircraft_name,
      count(*)::int as flights, coalesce(sum(f.duration_minutes), 0)::numeric as minutes,
      count(*) filter (where f.had_anomaly)::int as anomalies
    from public.job_flights f
    join public.jobs j on j.id = f.job_id
    join public.equipment e on e.id = f.aircraft_equipment_id
    where f.organization_id = org and f.voided_at is null
      and f.takeoff_at::date between period_start and period_end
    group by f.job_id, j.service_type, f.aircraft_equipment_id, e.name
  ), events as (
    select job_id, count(*)::int as safety_events
    from public.job_safety_events
    where organization_id = org and coalesce(occurred_at, created_at::date) between period_start and period_end
    group by job_id
  ), reports as (
    -- Reports submitted count by submission date; near misses count by when they happened, to match flight hours.
    select job_id,
      count(*) filter (where created_at::date between period_start and period_end)::int as reports,
      count(*) filter (where report_type = 'Near Miss' and coalesce(occurred_on, created_at::date) between period_start and period_end)::int as near_misses
    from public.safety_reports
    where organization_id = org and (
      created_at::date between period_start and period_end
      or coalesce(occurred_on, created_at::date) between period_start and period_end
    )
    group by job_id
  ), job_rows as (
    select j.id as job_id, j.service_type,
      coalesce(ev.safety_events, 0) as safety_events,
      coalesce(r.near_misses, 0) as near_misses,
      coalesce(r.reports, 0) as reports
    from public.jobs j
    left join events ev on ev.job_id = j.id
    left join reports r on r.job_id = j.id
    where j.organization_id = org and (ev.job_id is not null or r.job_id is not null)
  )
  select jsonb_build_object(
    'period_start', period_start,
    'period_end', period_end,
    'flights', coalesce((select jsonb_agg(to_jsonb(fr) order by fr.aircraft_name, fr.job_id) from flight_rows fr), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(to_jsonb(jr) order by jr.job_id) from job_rows jr), '[]'::jsonb),
    'unlinked', jsonb_build_object(
      'reports', coalesce((select reports from reports where job_id is null), 0),
      'near_misses', coalesce((select near_misses from reports where job_id is null), 0)
    ),
    'corrective_actions', (
      select jsonb_build_object(
        -- A deadline counts once it has passed or the action is done, so work still due later in the
        -- period does not lower the on-time percentage before anyone could have missed it.
        'due_in_period', count(*) filter (
          where due_date between period_start and period_end and status <> 'Cancelled'
            and (due_date < current_date or status in ('Complete', 'Verified'))
        ),
        'completed_on_time', count(*) filter (
          where due_date between period_start and period_end and status in ('Complete', 'Verified')
            and completed_at::date <= due_date
        ),
        'overdue_now', count(*) filter (where status in ('Open', 'In Progress') and due_date < current_date)
      )
      from public.corrective_actions where organization_id = org
    )
  ) into result;
  return result;
end $$;

-- The de-identified bulletin content for one quarter, as a Safety Manager would review it before
-- publishing. Lessons carry their report id so the Safety Manager can choose and rewrite them;
-- publish_safety_bulletin publishes only the chosen ids and removes them from the content.
create or replace function public.safety_bulletin_draft(target_period_start date)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  org uuid := public.current_user_organization_id();
  period_end date;
  result jsonb;
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can prepare a safety bulletin.';
  end if;
  if target_period_start is null or extract(day from target_period_start) <> 1 or extract(month from target_period_start) not in (1, 4, 7, 10) then
    raise exception 'Choose the first day of a calendar quarter.';
  end if;
  period_end := (target_period_start + interval '3 months' - interval '1 day')::date;

  select jsonb_build_object(
    'period_start', target_period_start,
    'period_end', period_end,
    'totals', jsonb_build_object(
      'flights', (select count(*) from public.job_flights where organization_id = org and voided_at is null and takeoff_at::date between target_period_start and period_end),
      'flight_hours', (select round(coalesce(sum(duration_minutes), 0) / 60.0, 1) from public.job_flights where organization_id = org and voided_at is null and takeoff_at::date between target_period_start and period_end),
      'safety_events', (select count(*) from public.job_safety_events where organization_id = org and coalesce(occurred_at, created_at::date) between target_period_start and period_end),
      'reports', (select count(*) from public.safety_reports where organization_id = org and created_at::date between target_period_start and period_end),
      'near_misses', (select count(*) from public.safety_reports where organization_id = org and report_type = 'Near Miss' and coalesce(occurred_on, created_at::date) between target_period_start and period_end),
      'reports_closed', (select count(*) from public.safety_reports where organization_id = org and status = 'Closed' and closed_at::date between target_period_start and period_end),
      'actions_completed', (select count(*) from public.corrective_actions where organization_id = org and status in ('Complete', 'Verified') and completed_at::date between target_period_start and period_end)
    ),
    'lessons', coalesce((
      select jsonb_agg(jsonb_build_object(
        'report_id', r.id,
        'report_type', r.report_type,
        'hazard_categories', to_jsonb(r.hazard_categories),
        'contributing_factors', to_jsonb(r.contributing_factors),
        'lesson', r.closure_summary,
        'actions', coalesce((
          select jsonb_agg(jsonb_build_object('action_id', ca.id, 'title', ca.title, 'action_type', ca.action_type, 'status', ca.status) order by ca.action_number)
          from public.corrective_actions ca where ca.safety_report_id = r.id and ca.status <> 'Cancelled'
        ), '[]'::jsonb)
      ) order by r.closed_at)
      from public.safety_reports r
      where r.organization_id = org and r.status = 'Closed' and r.closed_at::date between target_period_start and period_end
    ), '[]'::jsonb),
    'improvements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'action_id', ca.id, 'title', ca.title, 'action_type', ca.action_type, 'source_type', ca.source_type
      ) order by ca.completed_at)
      from public.corrective_actions ca
      where ca.organization_id = org and ca.safety_report_id is null and ca.status in ('Complete', 'Verified')
        and ca.completed_at::date between target_period_start and period_end
    ), '[]'::jsonb)
  ) into result;
  return result;
end $$;

-- Publishes the bulletin for one quarter. The content is rebuilt here from the records, so it
-- holds only what safety_bulletin_draft would show, limited to the lessons and improvements the
-- Safety Manager reviewed and chose (included_report_ids; included_action_ids covers both other
-- improvements and each included lesson's own corrective actions), with any rewritten
-- lessons, and with the record ids removed. A report closed after the draft was reviewed is left
-- out, because nobody has checked its lesson. lesson_overrides maps a report id to replacement text.
create or replace function public.publish_safety_bulletin(
  target_period_start date,
  title_value text,
  introduction_value text default null,
  included_report_ids uuid[] default '{}',
  included_action_ids uuid[] default '{}',
  lesson_overrides jsonb default '{}'
) returns public.safety_bulletins
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  org uuid := public.current_user_organization_id();
  draft jsonb;
  lessons jsonb;
  improvements jsonb;
  result public.safety_bulletins;
begin
  draft := public.safety_bulletin_draft(target_period_start);
  if nullif(btrim(coalesce(title_value, '')), '') is null then raise exception 'Give the bulletin a title.'; end if;
  if lesson_overrides is not null and jsonb_typeof(lesson_overrides) <> 'object' then
    raise exception 'Rewritten lessons must be keyed by report.';
  end if;
  if exists (
    select 1 from public.safety_bulletins
    where organization_id = org and period_start = target_period_start and withdrawn_at is null
  ) then
    raise exception 'A bulletin is already published for this quarter. Withdraw it before publishing again.';
  end if;

  if exists (
    select 1 from jsonb_each_text(coalesce(lesson_overrides, '{}'::jsonb)) o
    where o.key = any(coalesce(included_report_ids, '{}')::text[]) and btrim(coalesce(o.value, '')) = ''
  ) then
    raise exception 'A published lesson cannot be empty. Rewrite it or leave it out.';
  end if;

  select coalesce(jsonb_agg(
    (item - 'report_id') || jsonb_build_object(
      'lesson', coalesce(nullif(btrim(lesson_overrides ->> (item ->> 'report_id')), ''), item ->> 'lesson'),
      -- A lesson's corrective actions are published only when the Safety Manager kept them too,
      -- because their titles can name a person, client, or place.
      'actions', coalesce((
        select jsonb_agg(a - 'action_id' order by o)
        from jsonb_array_elements(item -> 'actions') with ordinality as la(a, o)
        where (a ->> 'action_id')::uuid = any(coalesce(included_action_ids, '{}'))
      ), '[]'::jsonb))
    order by ordinality), '[]'::jsonb)
  into lessons
  from jsonb_array_elements(draft -> 'lessons') with ordinality as l(item, ordinality)
  where (item ->> 'report_id')::uuid = any(coalesce(included_report_ids, '{}'));

  select coalesce(jsonb_agg(item - 'action_id' order by ordinality), '[]'::jsonb)
  into improvements
  from jsonb_array_elements(draft -> 'improvements') with ordinality as i(item, ordinality)
  where (item ->> 'action_id')::uuid = any(coalesce(included_action_ids, '{}'));

  if jsonb_array_length(lessons) = 0 and jsonb_array_length(improvements) = 0
    and nullif(btrim(coalesce(introduction_value, '')), '') is null then
    raise exception 'There is nothing to publish for this quarter. Add an introduction or include at least one lesson.';
  end if;

  insert into public.safety_bulletins(organization_id, period_start, period_end, title, introduction, content, published_by)
  values (org, target_period_start, (draft ->> 'period_end')::date, btrim(title_value),
    nullif(btrim(coalesce(introduction_value, '')), ''),
    jsonb_build_object('totals', draft -> 'totals', 'lessons', lessons, 'improvements', improvements),
    auth.uid())
  returning * into result;
  return result;
end $$;

create or replace function public.withdraw_safety_bulletin(target_bulletin_id uuid, reason text)
returns public.safety_bulletins
language plpgsql security definer set search_path = pg_catalog, public as $$
declare org uuid := public.current_user_organization_id(); result public.safety_bulletins;
begin
  if org is null or not public.is_organization_safety_manager(org) then
    raise exception 'Only a Safety Manager can withdraw a safety bulletin.';
  end if;
  if nullif(btrim(coalesce(reason, '')), '') is null then raise exception 'Say why the bulletin is being withdrawn.'; end if;
  update public.safety_bulletins set withdrawn_at = now(), withdrawn_by = auth.uid(), withdraw_reason = btrim(reason)
  where id = target_bulletin_id and organization_id = org and withdrawn_at is null
  returning * into result;
  if result.id is null then raise exception 'Safety bulletin not found.'; end if;
  return result;
end $$;

revoke all on function public.save_safety_objective(uuid, text, text, text, numeric, text, text) from public, anon;
revoke all on function public.retire_safety_objective(uuid) from public, anon;
revoke all on function public.safety_performance_data(date, date) from public, anon;
revoke all on function public.safety_bulletin_draft(date) from public, anon;
revoke all on function public.publish_safety_bulletin(date, text, text, uuid[], uuid[], jsonb) from public, anon;
revoke all on function public.withdraw_safety_bulletin(uuid, text) from public, anon;
grant execute on function public.save_safety_objective(uuid, text, text, text, numeric, text, text) to authenticated;
grant execute on function public.retire_safety_objective(uuid) to authenticated;
grant execute on function public.safety_performance_data(date, date) to authenticated;
grant execute on function public.safety_bulletin_draft(date) to authenticated;
grant execute on function public.publish_safety_bulletin(date, text, text, uuid[], uuid[], jsonb) to authenticated;
grant execute on function public.withdraw_safety_bulletin(uuid, text) to authenticated;
