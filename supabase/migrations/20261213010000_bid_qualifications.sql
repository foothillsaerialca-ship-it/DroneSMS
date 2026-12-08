-- File purpose: Bid qualifications. Proposals record which qualification sections their PDF includes (pilot
-- certificates, training and qualifications, aircraft, insurance, authorizations, safety program, safety record).
-- Insurance policies can carry the carrier-issued certificate of insurance (COI), stored privately per
-- organization, so a proposal can append it.
-- Fallback/error behavior: Only an owner, admin, or Safety Manager can attach or remove a certificate, the same
-- people who maintain insurance records. A replaced or removed certificate file is queued for deletion after
-- 7 days by the existing storage cleanup job.
-- Known limitation: Certificates are not scanned; only PDF, JPEG, PNG, and WebP files up to 20 MB are accepted.

-- Must match qualificationSections in src/app/frontend/features/jobs/lib/bid-qualifications.ts.
alter table public.proposals
  add column qualification_sections text[] not null default '{}',
  add constraint proposals_qualification_sections_check check (qualification_sections <@ array[
    'pilot_certificates', 'training_qualifications', 'aircraft', 'insurance', 'authorizations', 'safety_program', 'safety_record'
  ]::text[]);
comment on column public.proposals.qualification_sections is 'Qualification sections the proposal PDF includes after the acceptance page, for bids that ask for them.';

alter table public.insurance_policies
  add column certificate_path text,
  add column certificate_file_name text check (certificate_file_name is null or length(certificate_file_name) <= 255),
  add column certificate_mime_type text check (certificate_mime_type is null or certificate_mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  add column certificate_uploaded_at timestamptz,
  add column certificate_uploaded_by uuid references auth.users(id) on delete set null,
  add constraint insurance_policies_certificate_complete check (
    (certificate_path is null) = (certificate_file_name is null) and (certificate_path is null) = (certificate_mime_type is null)
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('insurance-certificates', 'insurance-certificates', false, 20971520, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Files live at <organization id>/<policy id>/<file>. Members read their organization's certificates;
-- only people who maintain insurance upload, and only under a current policy of their organization.
-- There is no update policy, and attached files cannot be deleted directly: replacing or removing a
-- certificate goes through set_insurance_certificate, which queues the old file for cleanup.
drop policy if exists "Members can view organization insurance certificates" on storage.objects;
create policy "Members can view organization insurance certificates"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'insurance-certificates'
    and (storage.foldername(name))[1] = public.current_user_organization_id()::text
  );

drop policy if exists "Insurance maintainers can upload certificates" on storage.objects;
create policy "Insurance maintainers can upload certificates"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'insurance-certificates'
    and (storage.foldername(name))[1] = public.current_user_organization_id()::text
    and public.has_organization_role(public.current_user_organization_id(), array['owner','admin','safety_manager']::text[])
    and exists (
      select 1 from public.insurance_policies p
      where p.id::text = (storage.foldername(objects.name))[2]
        and p.organization_id = public.current_user_organization_id()
        and p.archived_at is null
    )
  );

-- Lets the uploader clean up a file that was never attached (for example when attaching failed).
-- Attached certificates are replaced or removed only through set_insurance_certificate.
drop policy if exists "Insurance maintainers can delete unattached certificates" on storage.objects;
create policy "Insurance maintainers can delete unattached certificates"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'insurance-certificates'
    and (storage.foldername(name))[1] = public.current_user_organization_id()::text
    and public.has_organization_role(public.current_user_organization_id(), array['owner','admin','safety_manager']::text[])
    and not exists (select 1 from public.insurance_policies p where p.certificate_path = objects.name)
  );

-- Attaches an uploaded certificate to a policy (storage_path_value set) or removes it (null). The file must
-- already be uploaded under <organization id>/<policy id>/. The previous file, if any, is queued for deletion.
create or replace function public.set_insurance_certificate(
  target_policy_id uuid,
  storage_path_value text default null,
  file_name_value text default null,
  mime_type_value text default null
) returns public.insurance_policies
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  org uuid := public.current_user_organization_id();
  policy public.insurance_policies;
  result public.insurance_policies;
begin
  if org is null or not public.has_organization_role(org, array['owner','admin','safety_manager']::text[]) then
    raise exception 'Only an owner, admin, or Safety Manager can maintain insurance records.';
  end if;
  select * into policy from public.insurance_policies
  where id = target_policy_id and organization_id = org and archived_at is null for update;
  if policy.id is null then raise exception 'Policy not found, or it has been archived.'; end if;

  if storage_path_value is not null then
    if storage_path_value not like org::text || '/' || policy.id::text || '/%' then
      raise exception 'The certificate file does not belong to this policy.';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'insurance-certificates' and o.name = storage_path_value) then
      raise exception 'The certificate file was not uploaded. Try again.';
    end if;
    if nullif(btrim(coalesce(file_name_value, '')), '') is null then raise exception 'The certificate file needs a name.'; end if;
    if mime_type_value is null or mime_type_value not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then
      raise exception 'Upload the certificate as a PDF, JPEG, PNG, or WebP file.';
    end if;
  end if;

  if policy.certificate_path is not null and policy.certificate_path is distinct from storage_path_value then
    insert into public.storage_cleanup_queue(bucket_id, object_path, reason, delete_after)
    values ('insurance-certificates', policy.certificate_path, 'Insurance certificate replaced or removed', now() + interval '7 days')
    on conflict do nothing;
  end if;

  update public.insurance_policies set
    certificate_path = storage_path_value,
    certificate_file_name = case when storage_path_value is null then null else left(btrim(file_name_value), 255) end,
    certificate_mime_type = case when storage_path_value is null then null else mime_type_value end,
    certificate_uploaded_at = case when storage_path_value is null then null else now() end,
    certificate_uploaded_by = case when storage_path_value is null then null else auth.uid() end,
    updated_by = auth.uid(), updated_at = now()
  where id = policy.id
  returning * into result;
  return result;
end $$;

revoke all on function public.set_insurance_certificate(uuid, text, text, text) from public, anon;
grant execute on function public.set_insurance_certificate(uuid, text, text, text) to authenticated;
