-- File purpose: Limits who can change a personnel record's email, because the email decides which login the record
-- links to. Without this, anyone allowed to edit personnel (owner, admin, safety manager, operator) could put their
-- own email on another person's record, link to it, and sign off JHAs or Ready to Operate as that RPIC or Safety
-- Manager. That worked on unlinked records through claim_personnel_identity, and on linked records once
-- 20261213235618 made an email change clear the link.
--   * Owners and admins can change any record's email in their organization.
--   * Anyone can change the email on their own linked record. The link is then cleared, so this can't take over
--     anyone else's record.
--   * Everyone else gets an error. Other personnel fields are not affected.
-- Fallback/error behavior: Applies only to API callers (the authenticated and anon roles), like
-- guard_personnel_user_link. Server-side functions and maintenance run as other roles and are not limited.
-- Emails are compared trimmed and case-insensitively, so saving a form that re-sends the same address passes.

create or replace function public.guard_personnel_email_change()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and lower(btrim(coalesce(new.email, ''))) is distinct from lower(btrim(coalesce(old.email, '')))
     and not public.has_organization_role(old.organization_id, array['owner', 'admin']::text[])
     and (old.user_id is null or old.user_id is distinct from auth.uid()) then
    raise exception 'Only an owner or admin can change this person''s email. People can change the email on their own linked record.';
  end if;
  return new;
end
$$;

drop trigger if exists guard_personnel_email_change on public.personnel;
create trigger guard_personnel_email_change
  before update on public.personnel
  for each row execute function public.guard_personnel_email_change();

-- Trigger-only; nobody should call it through the API.
revoke all on function public.guard_personnel_email_change() from public, anon, authenticated;
