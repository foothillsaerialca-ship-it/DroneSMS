-- Structured post-incident checklist on job Safety Events (Phase 1, docs/roadmap.md).
--
-- The checklist captures the immediate response steps the Caltrans UAS handbook and the UC CoE
-- report expect after an accident or incident: make the scene safe, care for anyone hurt, secure
-- the site, preserve evidence, photograph it, record conditions and witnesses, and notify the
-- people who need to know. Each item is either done or not applicable; a missing item is still
-- outstanding. It can be filled in when the event is recorded and completed later.

-- Must match postIncidentChecklistItems in src/app/frontend/features/jobs/lib/post-incident-checklist.ts.
create or replace function public.valid_post_incident_checklist(states jsonb)
returns boolean language sql immutable set search_path = pg_catalog, public as $$
  select jsonb_typeof(coalesce(states, '{}'::jsonb)) = 'object'
    and not exists (
      select 1 from jsonb_each(coalesce(states, '{}'::jsonb)) entry
      where entry.key not in (
        'scene_made_safe', 'injured_people_cared_for', 'site_secured', 'evidence_preserved',
        'photos_taken', 'conditions_recorded', 'witnesses_recorded', 'notifications_made'
      )
      or entry.value not in ('"done"'::jsonb, '"not_applicable"'::jsonb)
    )
$$;

alter table public.job_safety_events
  add column post_incident_checklist jsonb not null default '{}'::jsonb
    check (public.valid_post_incident_checklist(post_incident_checklist)),
  add column post_incident_notes text check (post_incident_notes is null or length(post_incident_notes) <= 4000),
  add column post_incident_updated_by uuid references auth.users(id) on delete set null,
  add column post_incident_updated_at timestamptz;

comment on column public.job_safety_events.post_incident_checklist is
  'Immediate response steps: each key is done or not_applicable; a missing key is outstanding.';

create or replace function public.save_post_incident_checklist(target_event_id uuid, states jsonb, notes text default null)
returns public.job_safety_events
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result public.job_safety_events;
begin
  select * into result from public.job_safety_events
  where id = target_event_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Safety event not found.'; end if;
  if not public.has_organization_role(result.organization_id, array['owner','admin','safety_manager','operator']::text[]) then
    raise exception 'Your organization role is read-only for this operation.';
  end if;
  if not public.valid_post_incident_checklist(states) then raise exception 'The post-incident checklist has an unknown item or answer.'; end if;
  if notes is not null and length(notes) > 4000 then raise exception 'Keep the notes under 4,000 characters.'; end if;
  update public.job_safety_events set
    post_incident_checklist = coalesce(states, '{}'::jsonb),
    post_incident_notes = nullif(btrim(coalesce(notes, '')), ''),
    post_incident_updated_by = auth.uid(),
    post_incident_updated_at = now()
  where id = target_event_id returning * into result;
  return result;
end $$;

-- Events recorded before 20261031000000_part107_operational_compliance_gates were left with
-- faa_reportability_assessed = false, and the reportability trigger refused every update to them,
-- so their checklist could never be saved. An update that keeps such an event unassessed is now
-- allowed; it cannot fabricate reportability evidence, and new events must still be assessed.
-- Recording an FAA report still needs a reportability deadline, which a legacy event lacks.
create or replace function public.z_validate_safety_event_reportability()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not coalesce(new.faa_reportability_assessed, false)
    and not (tg_op = 'UPDATE' and not coalesce(old.faa_reportability_assessed, false)) then
    raise exception 'Assess Part 107 reportability before creating a Safety Event.';
  end if;
  if new.faa_reportability_assessed and (
    new.occurred_at is null
    or new.serious_injury is null
    or new.loss_of_consciousness is null
    or new.non_suas_property_total_loss is null
    or new.non_suas_property_damage_cost_usd is null
    or (new.non_suas_property_total_loss and new.non_suas_property_fair_market_value_usd is null)
  ) then
    raise exception 'Record the event date and each reportability answer before saving the Safety Event.';
  end if;
  if new.faa_reported_at is not null and new.faa_report_deadline is null then
    raise exception 'This event does not meet the recorded Part 107 reportability criteria.';
  end if;
  return new;
end
$$;
revoke all on function public.z_validate_safety_event_reportability() from public, anon, authenticated;

revoke all on function public.valid_post_incident_checklist(jsonb) from public, anon;
grant execute on function public.valid_post_incident_checklist(jsonb) to authenticated;
revoke all on function public.save_post_incident_checklist(uuid, jsonb, text) from public, anon;
grant execute on function public.save_post_incident_checklist(uuid, jsonb, text) to authenticated;
