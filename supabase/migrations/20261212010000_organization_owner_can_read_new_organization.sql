-- File purpose: Lets a user read the organization they own, so company onboarding can create it.
-- Company onboarding inserts the organization and asks for its id back (insert ... returning).
-- Postgres checks the returned row against the select policy before the after-insert trigger
-- creates the owner's membership, so "Members can view their organizations" alone refused the
-- new row and onboarding failed with "new row violates row-level security policy".
-- Fallback/error behavior: Members still see only their own organizations; the owner clause adds
-- no other rows, because the owner of an organization is always one of its members.

drop policy if exists "Members can view their organizations" on public.organizations;
create policy "Members can view their organizations"
  on public.organizations for select to authenticated
  using (public.is_organization_member(id) or owner_user_id = (select auth.uid()));
