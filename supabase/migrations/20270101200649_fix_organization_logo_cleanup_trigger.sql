-- File purpose: Lets organizations add, replace, and remove their logo again.
-- enqueue_storage_cleanup is shared by three tables. It tested the table name and old.deleted_at in one condition, but
-- PL/pgSQL resolves every field in a condition before evaluating it, so the "and" did not protect the field. Every
-- logo_path change on organizations failed with: record "old" has no field "deleted_at".
-- Each table's fields are now read only inside that table's own branch. What is queued, and for how long, is unchanged.
-- Fallback/error behavior: Changes that leave no file behind queue nothing. The triggers themselves are not recreated,
-- and "create or replace" keeps the function's existing grants.

create or replace function public.enqueue_storage_cleanup()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_table_name = 'equipment_reference_documents' then
    if tg_op = 'DELETE' then
      insert into public.storage_cleanup_queue(bucket_id, object_path, reason, delete_after)
      values ('equipment-reference-documents', old.storage_path, 'Reference metadata deleted', now() + interval '7 days') on conflict do nothing;
    end if;
  elsif tg_table_name = 'job_hazard_photos' then
    if tg_op = 'UPDATE' then
      if old.deleted_at is null and new.deleted_at is not null then
        insert into public.storage_cleanup_queue(bucket_id, object_path, reason, delete_after)
        values ('job-evidence-photos', new.photo_url, 'Hazard evidence retention elapsed', now() + interval '2585 days') on conflict do nothing;
        if new.thumbnail_url is not null then
          insert into public.storage_cleanup_queue(bucket_id, object_path, reason, delete_after)
          values ('job-evidence-photos', new.thumbnail_url, 'Hazard thumbnail retention elapsed', now() + interval '2585 days') on conflict do nothing;
        end if;
      end if;
    end if;
  elsif tg_table_name = 'organizations' then
    if tg_op = 'UPDATE' then
      if old.logo_path is not null and old.logo_path is distinct from new.logo_path then
        insert into public.storage_cleanup_queue(bucket_id, object_path, reason, delete_after)
        values ('organization-logos', old.logo_path, 'Organization logo replaced', now() + interval '7 days') on conflict do nothing;
      end if;
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
