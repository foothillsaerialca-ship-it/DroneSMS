/**
 * File purpose: Explains why an RPIC or Safety Manager sign-off is unavailable when that person's record has no linked login.
 * Fallback/error behavior: Renders nothing when the record is linked or missing.
 * Known limitation: Linking happens when the person signs in with the email on their record; this notice cannot link it.
 */

/**
 * Renders a notice under a sign-off whose assigned person has no linked login.
 * Fallback/error behavior: Returns null for a linked or absent person.
 */
export function UnlinkedLoginNotice({ person }: { person: { full_name: string; user_id?: string | null } | null | undefined }) {
  if (!person || person.user_id) return null;
  return (
    <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
      {person.full_name}&apos;s personnel record isn&apos;t linked to a login yet, so no one can sign this off. They need to sign in
      with the email on their personnel record. If the email is wrong, correct it in Personnel.
    </p>
  );
}
