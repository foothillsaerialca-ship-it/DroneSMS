-- File purpose: Part 107 recurrent training always lasts 24 calendar months (14 CFR 107.65). When it is
-- completed without an expiry, complete_training now records one: the last day of the 24th calendar
-- month after the month of completion. Validating it then moves the person's recurrent-training due
-- date forward, as for records that had an expiry entered. The client fills in the same date.
-- Records already completed or validated without an expiry get one, and validated ones move the
-- due date forward now.
-- Fallback/error behavior: An expiry entered by hand is kept. Other training categories are unchanged.

create or replace function public.part_107_recurrent_expiry(completed date)
returns date language sql immutable set search_path = pg_catalog as $$
  select (date_trunc('month', completed) + interval '25 months' - interval '1 day')::date
$$;
revoke all on function public.part_107_recurrent_expiry(date) from public, anon;
grant execute on function public.part_107_recurrent_expiry(date) to authenticated;

create or replace function public.complete_training(
  target_record_id uuid,
  completed_on_value date,
  evidence text,
  expires_on_value date default null
) returns public.training_records
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  result public.training_records;
  is_trainee boolean;
  expiry date := expires_on_value;
begin
  select * into result from public.training_records
  where id = target_record_id and organization_id = public.current_user_organization_id() for update;
  if result.id is null then raise exception 'Training record not found.'; end if;
  is_trainee := exists (select 1 from public.personnel where id = result.personnel_id and user_id = auth.uid());
  if not is_trainee and not public.is_organization_safety_manager(result.organization_id) then
    raise exception 'Only the trainee or a Safety Manager can record completion.';
  end if;
  if result.status <> 'Assigned' then raise exception 'This training is already %.', lower(result.status); end if;
  if completed_on_value is null or completed_on_value > current_date + 1 then raise exception 'Enter the date the training was completed.'; end if;
  if nullif(btrim(coalesce(evidence, '')), '') is null then raise exception 'Describe the completion evidence, such as a certificate number or instructor.'; end if;
  if expiry is null and result.training_category = 'Part 107 recurrent' then
    expiry := public.part_107_recurrent_expiry(completed_on_value);
  end if;
  if expiry is not null and expiry <= completed_on_value then raise exception 'The expiry must be after the completion date.'; end if;
  update public.training_records set status = 'Completed', completed_on = completed_on_value,
    completion_evidence = btrim(evidence), expires_on = expiry,
    completed_by = auth.uid(), completed_at = now(), updated_at = now()
  where id = target_record_id returning * into result;
  perform public.log_training_event(result, 'Completed', evidence);
  return result;
end $$;

update public.training_records
set expires_on = public.part_107_recurrent_expiry(completed_on), updated_at = now()
where training_category = 'Part 107 recurrent' and expires_on is null and completed_on is not null
  and status in ('Completed', 'Validated');

update public.personnel p
set part_107_expiration_date = greatest(coalesce(p.part_107_expiration_date, latest.expires_on), latest.expires_on), updated_at = now()
from (
  select personnel_id, max(expires_on) as expires_on
  from public.training_records
  where training_category = 'Part 107 recurrent' and status = 'Validated' and expires_on is not null
  group by personnel_id
) latest
where p.id = latest.personnel_id
  and latest.expires_on > coalesce(p.part_107_expiration_date, '-infinity'::date);
