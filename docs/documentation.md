# DroneSMS documentation and implementation history

## Document control

| Field | Value |
| --- | --- |
| Application | DroneSMS |
| Package version | `0.1.0` |
| Documentation baseline | 2026-10-31 |
| Recorded deployment | `https://7067bf63.dronesms-app.pages.dev/` |
| Primary source of truth | Current source, package manifests, and Supabase migrations |

This document records the application as implemented at the audit date. Planning documents describe future direction and are not evidence that a feature is complete.

## Product purpose

DroneSMS is a multi-tenant operational safety system for commercial drone operators. It connects proposals and jobs to personnel/equipment readiness, operational JHAs, pre-flight checks, safety events, photo evidence, closeout records, and PDF artifacts. Supabase enforces organization-scoped access while the React client supplies the operational workflow.

## Part 107 implementation update (2026-10-31)

The current application and migration `supabase/migrations/20261031000000_part107_operational_compliance_gates.sql` add explicit Part 107 checks to JHA completion and Ready to Operate. These are operator-entered controls, not legal determinations, external airspace/weather lookups, or FAA reporting services. The RPIC remains responsible for confirming current regulations, airspace, conditions, aircraft limitations, and applicable exceptions.

| Requirement | Implemented behavior |
| --- | --- |
| 14 CFR §107.9 accident reporting | New Safety Events require the event date, injury/loss-of-consciousness answers, and non-aircraft property damage answers. Qualifying events receive a calculated deadline 10 calendar days after the operation. Users can record a filed report reference after filing through FAA channels; DroneSMS does not file it. |
| 14 CFR §107.41 controlled airspace | Ready to Operate requires recorded prior ATC approval and a reference in Class B/C/D, and in Class E only when the operation is in a designated airport surface area. LAANC is a way to request authorization, not authorization itself. |
| 14 CFR §107.51 weather | JHA completion requires at least 3 statute miles visibility, 500 feet below clouds, and 2,000 feet horizontally. Wind is compared to the aircraft's recorded manufacturer maximum when available; the regulation does not set a universal wind maximum. Precipitation requires checking the specific aircraft's manufacturer limits. |
| 14 CFR §§107.13, 107.15 and Part 89 | A drone must have an FAA registration number, a positive condition-for-safe-operation confirmation, and a Remote ID pathway recorded as Standard Remote ID, FRIA, or an operator-verified applicable exception. DroneSMS does not determine whether an exception applies. |
| 14 CFR §§107.64–107.65 | A Part 107 certificate number remains required, but the certificate is no longer treated as expiring. The legacy `personnel.part_107_expiration_date` storage column is now labeled and treated by the UI as the recurrent-training due date. Organizations must review old values and correct any values that were entered as certificate expiration dates. The existing training override cannot substitute for an unexpired recurrent-training due date. |

Primary official references:

- [14 CFR §107.9 — Accident reporting](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107/section-107.9)
- [14 CFR §107.13 — Registration](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107/section-107.13)
- [14 CFR §107.15 — Condition for safe operation](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107/section-107.15)
- [14 CFR §107.41 — Operation in certain airspace](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107/section-107.41)
- [14 CFR §107.49 — Preflight familiarization, inspection, and actions](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107/section-107.49)
- [14 CFR §107.51 — Operating limitations](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107/section-107.51)
- [14 CFR §107.65 — Aeronautical knowledge recency](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107/section-107.65)
- [FAA Remote Identification guidance](https://www.faa.gov/uas/getting_started/remote_id)

Workflow changes include explicit JHA step progress labels and earlier per-step validation, truthful RPIC acceptance wording, MOC impact-answer/comment requirements enforced in both the UI and database, a responsive Job File jump menu, a narrower medium desktop sidebar, aligned checkboxes, and a completed-state label for the pre-flight action. The organization Safety Manager remains a distinct person from the RPIC for JHA role reviews; SMS now explains that solo operators need a second active organization member.

The new migration has not been applied to any hosted database as part of this change. Before production rollout, take and verify a restorable backup, review the exact pending migration plan, confirm existing Part 107 date values, test the full migration history on a non-production project, and explicitly authorize production deployment. See [install.md](install.md).

## Privacy, terms, and third-party licenses

The authenticated shell is blocked until each account acknowledges the current [Privacy Policy](privacy-policy.md) and accepts the current [Terms of Service](terms-of-service.md). The consent migration stores per-account flags, timestamps, and accepted versions. A database trigger resets the corresponding flag and timestamp whenever the version in `legal_document_versions` changes, so deployers must update that version row when publishing revised terms or privacy text. Acceptance is recorded only by an authenticated, version-bound RPC; direct profile writes cannot forge it. Active sessions recheck when the app returns to focus, and users can review either document again from Organization Settings.

These policies describe the current product at a high level. The Terms are an initial draft and are not a substitute for counsel review; confirm the service operator identity, jurisdiction, retention periods, vendor/subprocessor details, and applicable privacy obligations before commercial deployment. DroneSMS records user-entered safety information but does not determine legal compliance, authorize flights, or replace operator responsibility.

The complete dependency/license inventory is [licenses.md](licenses.md), generated from the exact package lockfile including runtime and development dependencies. Regenerate it after dependency changes with `npm run licenses:generate`. The production build separately emits full license notices for bundled browser dependencies at `/vendor-licenses.txt`.

## Architecture

### Client

- React 18 single-page application mounted by `src/app/frontend/main.tsx`
- React Router route tree in `src/app/router.tsx`
- Authenticated responsive shell and navigation
- Feature-local React state and Supabase requests
- Tailwind CSS presentation
- Browser-side PDF builder for proposals and job closeout packets

### Backend services

- Supabase email/password Authentication
- Postgres tables and RPC functions
- Organization-scoped row-level-security policies
- Storage for organization logos, JHA evidence, generated documents, and equipment references
- Environment-aware Supabase adapter with a missing-configuration fallback

### Configuration

- `VITE_SUPABASE_URL`: required hosted project URL
- `VITE_SUPABASE_ANON_KEY`: required browser-safe publishable key
- `VITE_APP_URL`: optional redirect origin; browser origin and then `/` are fallbacks
- `VITE_BETA_WELCOME_ENABLED=false`: optional build-time override that hides the beta welcome and BETA badges regardless of the admin setting
- Vite aliases: `@backend`, `@frontend`, and `@app`

## Application routes

| Route | Access | Purpose |
| --- | --- | --- |
| `/` | Public | Product landing page |
| `/login`, `/register` | Public | Authentication entry |
| `/forgot-password`, `/reset-password` | Public | Password recovery |
| `/auth/callback` | Public | Email confirmation/auth callback |
| `/onboarding/company` | Authenticated | Organization creation or recovery |
| `/dashboard` | Authenticated | Workflow and attention summaries |
| `/jobs`, `/proposals` | Authenticated | Job/proposal repositories |
| `/jobs/new`, `/proposals/new` | Authenticated | New records |
| `/proposals/:proposalId/edit` | Authenticated | Proposal editing |
| `/jobs/:jobId` | Authenticated | Job editing |
| `/jobs/:jobId/hub` | Authenticated | Assignments, linked authorizations and insurance, flight log, events, closeout, and exports |
| `/jobs/:jobId/templates/jha` | Authenticated | Multi-step JHA |
| `/jobs/:jobId/templates/preflight` | Authenticated | Pre-flight checklist |
| `/personnel`, `/equipment` | Authenticated | Resource repositories; the roster shows each person's training currency (Current / Attention / Not current) |
| `/equipment/:equipmentId` | Authenticated | One equipment item's record: maintenance intervals and what is due, maintenance performed, flight time, change history, and authorizations naming it |
| `/compliance` | Authenticated | Authorization register (waivers, airspace authorizations, COAs, permits) and insurance policies with additional insureds and certificates of insurance |
| `/personnel/:personnelId` | Authenticated | One person's record: currency status, aircraft-class qualifications, training history with assign/complete/validate steps, and flight time |
| `/sms` | Authenticated | SMS role, program language, and the Safety Manager's safety report queue |
| `/sms/actions` | Authenticated | Corrective action register: open, overdue, assigned to me, and awaiting verification |
| `/sms/report` | Authenticated | Quick near-miss, hazard, and safety-concern report (optionally anonymous) and the reporter's own report status |
| `/sms/performance` | Authenticated | Safety objectives and safety performance indicators: rates per 100 flight hours overall, by aircraft, and by service type |
| `/sms/bulletins` | Authenticated | Quarterly de-identified safety bulletins; Safety Managers prepare, publish, and withdraw them |
| `/sms/audits` | Authenticated | Internal audit register, findings, and corrective actions raised from findings; yearly audit reminder |
| `/sms/meetings` | Authenticated | Safety meeting log with attendees, and the regular meeting schedule |
| `/settings/account` | Authenticated | Account security and future placeholders |
| `/settings/organization` | Authenticated | Organization settings |
| `/reports` | Authenticated | Placeholder report page |
| `/about` | Authenticated | Team/about information |
| `/admin` | Platform admins | App-wide settings, admin list, and admin activity log |

Unknown routes redirect to `/`. `/settings` redirects to `/settings/organization`. Non-admins who open `/admin` are redirected to `/dashboard`, and only admins see the Admin navigation link.

## Implementation history

### Foundation and authentication

The application establishes a Vite/React/Tailwind shell, lazy Supabase client acquisition, protected routes, and a shared authentication provider. Authentication includes registration with password validation, email confirmation, login, verification resend, password recovery/reset, password updates, secure email-change requests, and sign-out. Missing Supabase configuration produces actionable service errors rather than failing module import.

### Organizations and settings

Users can create or recover an owned organization and profile relationship. Settings include identity/contact fields, logo storage, credentials, service commitments, stop-work language, and operational defaults. The SMS page supports Safety Manager designation and program language. Account security supports password and email changes; other account cards are future placeholders.

### Proposals and jobs

Proposal authoring captures client/site details, service type, default/custom scope, deliverables, exclusions, price/terms, airspace findings, proposed RPIC/crew, equipment, and preliminary hazards. Users can generate proposal PDFs, update status, and convert a proposal to a job while copying applicable context. Jobs can also be created directly and edited.

### Operational job file

The job hub coordinates personnel/equipment assignments, readiness and expiration indicators, safety events, operation closeout, generated documents, and packet export. Generated records are retained through Supabase metadata/Storage and support opening, downloading, archiving, and stable naming.

### JHA and pre-flight

The JHA captures mission basics, site/surface/access conditions, exclusion-zone planning, airspace, environmental/runoff and applied-material controls, hazards/mitigations, regulatory citations, PPE, evidence photos, emergency information, certification, and independent Safety Manager/RPIC attestations. Signed photo URLs fall back to public URLs when necessary. The pre-flight workflow loads or creates one checklist per job, validates required items, and persists draft/complete state.

### Personnel and equipment

Personnel records track roles, RPIC credentials, certificate/training expiration, status, and readiness. Equipment covers aircraft and supporting equipment, maintenance, status, chemical/application fields, and reference documents. Readiness helpers classify incomplete, expired, due-soon, grounded/inactive, or ready conditions.

### PDF output

The browser PDF implementation creates proposal and job closeout packets without a PDF framework dependency. It supports text wrapping, sections, tables, images, branding, hazards, crew/equipment summaries, chemical references, pre-flight/JHA summaries, evidence photos, closeout content, Storage retention, and downloads. Missing optional data uses renderer-defined placeholders or omission; other failures surface to the page.

## File and function documentation policy

Every TypeScript/TSX module now begins with a purpose, fallback/error, and known-issue note. Named functions, components, event handlers, and PDF methods have adjacent responsibility and failure-behavior comments. Every top-level type alias, interface, class, and significant collection/object data structure has an adjacent purpose, fallback/error, and runtime-limitation comment. Inline anonymous React callbacks and temporary expression-local objects are covered by their owning named function/component. CSS, SVG, HTML, build configuration, and SQL migrations have format-appropriate headers. Every migration-created table and SQL RPC/trigger function has adjacent purpose and limitation comments.

### Module inventory

- `src/app/backend`: environment lookup and lazy Supabase client
- `features/auth`: auth state, protection, onboarding, and credential pages
- `dashboard`: summary derivation and data loading
- `equipment` and `personnel`: repositories, validation, and readiness
- `jobs/pages`: proposals, jobs, hub, JHA, and pre-flight workflows
- `jobs/lib`: scope defaults, operational rules, attestations, documents, and PDF engine
- `safety/lib`: service normalization and fallback hazard library
- `settings` and `sms`: identity, defaults, security, and safety designation
- `navigation`, `information`, and `reports`: supporting UI
- `supabase/migrations`: schema, RLS, RPC, and Storage history

## Redundancy audit and consolidation

The 2026-08-25 structure audit compared top-level type shapes, option collections, and normalized named-function bodies. Behavior-equivalent definitions were consolidated into:

- `features/jobs/lib/workflow-types.ts`: canonical service types, proposal statuses, proposal-equipment snapshots, and proposal-equipment normalization
- `frontend/lib/date-utils.ts`: ISO date defaults, display formatting, and calendar-day calculations
- `frontend/lib/readiness.ts`: the shared readiness presentation contract
- `frontend/lib/organization.ts`: the common profile-to-organization lookup
- `frontend/lib/error-utils.ts`: the identical generic error fallback

This removed duplicate service/status arrays, duplicate proposal-equipment normalizers and overlapping equipment snapshot declarations, duplicate readiness result types, repeated day/date/today helpers, three identical simple organization lookups, and two identical generic error functions.

Similar structures were intentionally retained where merging would change meaning or weaken type safety: page-specific database projections, form-state contracts, typed state-update closures, domain-specific error fallbacks, the new-job owned-organization recovery path, and effect-local company identity loaders. Their resemblance is implementation symmetry rather than interchangeable domain data.

## Database and storage history

### `20260524000000_merged.sql`

Consolidates the initial schema and MVP additions: organizations/profiles, jobs/proposals, JHA/pre-flight, personnel/equipment assignment, hazards, generated documents, safety events, closeout, photo evidence, and reference documents. It also establishes indexes, RLS, Storage buckets/policies, integrity helpers, and defaults.

### `20260814000000_add_jha_site_planning_fields.sql`

Adds emergency/aviation facilities, work surface/site constraints, environmental concern categories, communication planning, chemical review, and related JHA fields.

### `20260814010000_add_airspace_workflow_fields.sql`

Adds relevant-airport/heliport, airspace-restriction, LAANC, and additional-authorization fields to proposals and JHAs.

### `20260821000000_add_safety_representative_designation.sql`

Adds an organization-scoped Safety Manager designation, membership trigger, index, and owner/member RLS policies.

### `20260821010000_add_jha_role_attestations.sql`

Adds independent Safety Manager review and RPIC acceptance identities/timestamps. Security-definer RPCs validate the current user against the organization designation or assigned RPIC. Designations are tightened to require an active, user-linked personnel record.

### `20261021000000_platform_admins.sql`

Adds platform admin accounts (trusted DroneSMS staff) and admin-managed app settings.

- `platform_admins` lists admin accounts. Browsers have no direct access; `is_platform_admin()` answers for the signed-in user.
- `list_platform_admins`, `grant_platform_admin(email, note)`, `revoke_platform_admin(user_id)`, and `set_app_setting(key, value)` refuse non-admins before doing anything. The last admin cannot be removed.
- `app_settings` holds non-sensitive app-wide switches and is readable by everyone, including signed-out pages. It is seeded with `beta_welcome_enabled = true`. Never store secrets in it.
- `platform_admin_audit` records every admin grant, revoke, and setting change; only admins can read it.

**Adding the first admin (one time only).** Run this in the Supabase SQL editor after the migration is applied, using the email of an existing account:

```sql
with granted as (
  insert into public.platform_admins (user_id, note)
  select id, 'Initial admin' from auth.users where lower(email) = lower('you@example.com')
  on conflict (user_id) do nothing
  returning user_id
)
insert into public.platform_admin_audit (action, actor_email, target_user_id, target_email)
select 'Granted admin', 'SQL editor (initial setup)', g.user_id, u.email
from granted g join auth.users u on u.id = g.user_id;
```

This also records the grant in the admin activity log, like every later grant. After that, admins add and remove other admins from the Admin page.

### `20261208010000_phase1_quick_wins.sql`

Phase 1 quick wins from `docs/roadmap.md`: adds `organizations.just_culture_statement` (default text matches `DEFAULT_JUST_CULTURE_STATEMENT`), adds the MOC change type "Software, firmware, or automation update", and makes `save_preflight_checklist` require the first aid kit, fire extinguisher, and PPE items on completion. Checklists completed earlier stay valid; their packets show those items as "Not recorded".

### `20261208020000_safety_reports.sql`

Adds `safety_reports` (SR-### numbers) for low-friction near-miss, hazard, and safety-concern reports.

- `submit_safety_report` is open to every member. Two prompts are required; categories, date, job, and location are optional. An anonymous report stores no reporter identity, so it cannot be followed or traced.
- Named reporters can read their own reports; Safety Managers (owner, admin, safety_manager roles, and the designated Safety Manager) read all of the organization's reports.
- `acknowledge_safety_report` (New → Acknowledged, message required) and `close_safety_report` (summary required) are Safety Manager only. The reporter sees the acknowledgment and the closure summary.
- Injury and damage incidents stay on job Safety Events, which carry the Part 107 reportability assessment.

### `20261208030000_corrective_actions.sql`

Adds investigations and corrective actions (CA-### numbers).

- `safety_reports` and `hazard_library_reviews` (safety event reviews) gain `root_cause` and `contributing_factors`. `valid_contributing_factors` holds the factor list, which must match `contributingFactorOptions`. `record_safety_report_investigation` moves a report to Investigating.
- `corrective_actions` links to exactly one source: a safety report, a safety event, a Safety Assurance review, or Other. Each action has a type, an optional owner from active personnel, and a due date. The job is copied from the source for context.
- Workflow: Safety Managers create actions (`create_corrective_action`). The owner or a Safety Manager starts and completes them (`update_corrective_action_progress`); completion needs evidence. A Safety Manager verifies effectiveness or returns the action for more work (`verify_corrective_action`), or cancels it with a reason (`cancel_corrective_action`).
- `corrective_action_activity` logs every step.
- `close_safety_report` now refuses while any of the report's actions is not verified or cancelled.
- Every member can read the organization's actions; all writes go through the functions.

### `20261208040000_post_incident_checklist.sql`

Adds a post-incident checklist to job Safety Events.

- `post_incident_checklist` is JSON. Each item is `done` or `not_applicable`; a missing item is outstanding. The items are: scene made safe, injured people cared for, site secured, evidence preserved, photos taken, conditions recorded, witnesses recorded, and notifications made.
- `post_incident_notes` holds free-text notes.
- `valid_post_incident_checklist` checks the JSON on insert and update. Its keys must match `postIncidentChecklistItems`.
- The checklist can be started when the event is recorded. It is finished later through `save_post_incident_checklist`, which needs the owner, admin, safety_manager, or operator role.

### `20261209010000_flight_log.sql`

Adds a per-job flight log and flight-hour totals.

- `equipment.aircraft_class` records one of six classes: Small multirotor, Heavy multirotor, VTOL, Fixed-wing, Tethered, Dock-based. The list must match `aircraftClasses`.
- `job_flights` records pilot, aircraft (a Drone in the organization), takeoff and landing, a generated `duration_minutes`, an anomaly flag with a required description, and notes. Flights are numbered from a sequence and cannot land before takeoff, last over 24 hours, or be logged in the future.
- `log_job_flight` needs the owner, admin, safety_manager, or operator role. `void_job_flight` (reason required) is open to whoever logged the flight or a Safety Manager. Flights are never deleted; voided flights stay on record and stop counting.
- `pilot_flight_hours` and `aircraft_flight_hours` are `security_invoker` views that total non-voided flights.

### `20261209020000_training_and_qualifications.sql`

Adds the training log and pilot qualification tiers.

- `training_records` holds a course, category, optional aircraft class, due date, completion date and evidence, and expiry. Status moves Assigned → Completed → Validated, or to Cancelled; `training_record_events` keeps one row per step (Assigned, Completed, Validated, Returned, Cancelled).
- Workflow: Safety Managers assign (`assign_training`). The trainee or a Safety Manager completes with evidence (`complete_training`). A Safety Manager other than the trainee validates or returns it with a note (`validate_training`), or cancels it with a reason (`cancel_training`).
- Validating Part 107 recurrent training that has an expiry moves `personnel.part_107_expiration_date` forward, so the existing Ready to Operate check uses it.
- `pilot_qualifications` grants a tier (Supervised, Qualified, Senior) per person and aircraft class, with an optional wind limit. One active grant per class; a new grant supersedes the old one, and revoking needs a reason. Safety Managers grant and revoke, never for themselves.
- Currency status (red/yellow/green) is computed in the client by `currencyStatus` in `features/personnel/lib/training.ts`. Qualification checks in the job flight log are advisory and do not block Ready to Operate.
- The job packet adds Crew Training & Qualifications (currency as of packet generation) and Flight Log sections.

### `20261210010000_equipment_history_and_maintenance.sql`

Adds equipment change history and maintenance intervals.

- `equipment_history` is written by a trigger on `equipment` whenever status, FAA registration, serial number, Remote ID, airworthiness, or aircraft class changes, keeping the old and new values and who changed them. Existing equipment starts with an `Added` row.
- `maintenance_intervals` set a task per equipment item by flight hours, flights, days, or any combination; Safety Managers set and retire them (`save_maintenance_interval`, `retire_maintenance_interval`).
- `maintenance_records` are recorded by the owner, admin, safety_manager, or operator roles (`record_maintenance`) with the aircraft's logged hours at that date. Records are voided with a reason, never deleted (`void_maintenance_record`).
- `maintenance_interval_status` (a `security_invoker` view) gives hours, flights, and days since each active interval was last done, counting non-voided flights from the service date. Due status is computed in the client by `maintenanceDue`: due soon at 90%, overdue at 100%. Overdue maintenance stays a reminder and does not block Ready to Operate.

### `20261210020000_authorizations_and_insurance.sql`

Adds the authorization register and insurance records.

- `operating_authorizations` holds Part 107 waivers, airspace authorizations, COAs, Section 44807 exemptions, and agency or landowner permits: number, title, issuer, regulations waived, conditions, and effective and expiry dates. Optional `operating_authorization_pilots` and `operating_authorization_aircraft` lists limit who and what it approves; an empty list means any. Safety Managers add, edit, and revoke with a reason (`save_operating_authorization`, `revoke_operating_authorization`).
- `job_authorizations` links jobs to the authorizations they rely on (`set_job_authorization`, writer roles). Linking, unlinking, editing, or revoking marks the job's Ready to Operate stale.
- Ready to Operate (`zz_enforce_authorization_readiness`) refuses when a linked authorization is revoked, not yet in effect, or expired, when it lists pilots and the RPIC is not one of them, or when it lists aircraft and an assigned drone is not one of them. Jobs with no linked authorization are unaffected.
- `insurance_policies` (coverage, carrier, policy number, limits, dates) and `insurance_additional_insureds` (client and endorsement) are maintained by owners, admins, and Safety Managers. Insurance is shown on the job and in the packet; it does not block Ready to Operate.
- Fix: `z_enforce_regulatory_readiness` re-ran its checks when an approval was only being marked stale, so a change meant to mark Ready to Operate stale failed instead whenever the job no longer passed. Both readiness triggers now let stale updates through.
- The job packet adds Authorizations and Insurance sections, the post-incident checklist status on each Safety Event, and a Corrective Actions table.

### `20261211010000_safety_performance_and_bulletins.sql`

Adds safety objectives, the counts behind the safety performance indicators, and quarterly safety bulletins.

- `safety_objectives` sets a target on one indicator (safety events, near misses, or flight anomalies per 100 flight hours; safety reports submitted; overdue corrective actions; corrective actions completed on time), at most or at least, judged over the current quarter or year to date. Safety Managers save and retire them (`save_safety_objective`, `retire_safety_objective`).
- `safety_performance_data(period_start, period_end)` returns counts only, for any member: non-voided flights grouped by job and aircraft (flights, minutes, anomalies), safety events and near misses per job by when they happened, safety reports per job by when they were submitted, reports not linked to a job, and corrective-action timeliness (a deadline in the period counts once it has passed or the action is done, so work due later does not lower the on-time percentage). It never returns report text or who reported. The client (`summarizePerformance`) computes rates per 100 flight hours overall, by aircraft, and by service type. Objectives are judged on unrounded values; rounding is for display only, and percentages round down so a missed deadline never shows as 100%. Events are recorded per job, so a job's events count against every aircraft that flew it.
- `safety_bulletin_draft` (Safety Manager) lists the quarter's totals, a lesson for each report closed in the quarter (report type, hazard categories, contributing factors, the Safety Manager's closure summary, and its corrective actions), and other corrective actions completed in the quarter. It never includes the reporter's own words, names, jobs, locations, or exact dates.
- `publish_safety_bulletin` rebuilds the draft on the server, keeps only the lessons and improvements the Safety Manager reviewed and chose (a report closed after the draft was built is left out), applies rewritten lessons (an emptied lesson is refused, never replaced by the original), removes record ids, and stores the result in `safety_bulletins`, which every member can read. One bulletin per quarter; `withdraw_safety_bulletin` (with a reason) allows a corrected one.
- Uniform questions: `job_safety_events.hazard_categories` uses the same list as safety reports (`valid_hazard_categories`), and the safety event form asks for it.

### `20261211020000_internal_audits_and_safety_meetings.sql`

Adds the internal audit program and safety meeting records.

- `internal_audits` (title, areas, scope, date, auditor, status) and `internal_audit_findings` (nonconformity, observation, or good practice, with an area). Safety Managers plan and edit audits (`save_internal_audit`), record findings (`record_audit_finding`, which starts the audit), and complete (`complete_internal_audit`, with a summary) or cancel (`cancel_internal_audit`, only with no findings) them.
- Corrective actions gain the source `Internal Audit` and `audit_finding_id`. `raise_audit_finding_action` creates one from a nonconformity or observation, on an open or completed audit, so a cancelled action can be replaced. An audit cannot be completed while any nonconformity has no corrective action that is not cancelled. The page reminds when the yearly audit is due, a year after the last completed one.
- `safety_meetings` and `safety_meeting_attendees` record date, type (regular safety meeting, job safety briefing, post-event review, training session), topics, notes, who led it, optional job, and attendees from the organization's personnel. Owners, admins, Safety Managers, and operators record them (`record_safety_meeting`); the recorder or a Safety Manager voids one with a reason (`void_safety_meeting`). `organizations.safety_meeting_interval_days` (set by `set_safety_meeting_interval`) drives the "next regular meeting due" reminder.

### `20261212010000_organization_owner_can_read_new_organization.sql`

Fixes company onboarding on a new account. Onboarding inserts the organization and reads back its id in the same statement; Postgres checks the returned row against the select policy before the after-insert trigger adds the owner's membership, so "Members can view their organizations" refused it ("new row violates row-level security policy"). The policy now also lets the owner (`owner_user_id = auth.uid()`) read the organization. Members still see only their own organizations. Covered by `supabase/tests/organization_onboarding_test.sql`.

### `20261212020000_part107_recurrent_default_expiry.sql`

Part 107 recurrent training (14 CFR 107.65) lasts 24 calendar months, but completing it without typing an expiry left `expires_on` empty, so validating it never moved the person's recurrent-training due date. `public.part_107_recurrent_expiry(date)` returns the last day of the 24th calendar month after completion, and `complete_training` uses it when a Part 107 recurrent record is completed without an expiry. An expiry entered by hand is kept; other categories are unchanged. Records already completed or validated without an expiry get one, and validated ones move `personnel.part_107_expiration_date` forward when that is later. The pilot record page fills in the same date (`part107RecurrentExpiry` in `features/personnel/lib/training.ts`) when the completion date is entered, until the expiry is edited. The currency status counts only the latest validated Part 107 recurrent record, whatever its course name, so a backfilled older record does not show as lapsed once newer recurrent training was validated. Covered by `supabase/tests/part107_recurrent_expiry_test.sql` and `features/personnel/lib/training.test.ts`.

### Walkthrough usability fixes

- Safety reports: a refused action on an open report (such as closing it without a summary) now shows its message inside the report, next to the buttons, instead of at the top of the page.
- Pilot record: when currency is lapsed, lapsed items are listed first and items that are only coming up are listed under "Coming up", so they do not read as lapsed.

### `20261213010000_bid_qualifications.sql` (bid qualifications)

For clients and agencies that ask for qualifications with a bid. The proposal form has **Qualifications to Include**: one checkbox per section, saved in `proposals.qualification_sections` (checked against the seven known keys). Each chosen section prints in the proposal PDF after the acceptance page, under a QUALIFICATIONS heading, for the crew and aircraft selected on the proposal:

| Section | Prints | Warns on the proposal form when |
| --- | --- | --- |
| Pilot certificates & currency | Part 107 certificate number, recurrent-training due date, status | No crew; a pilot's certificate number or due date is missing; recurrent training expired or due within 30 days |
| Training & qualifications | Latest validated completion of each course, aircraft-class qualifications with wind limits | No crew; a red currency issue; a pilot with no aircraft-class qualification |
| Aircraft registration & maintenance | Serial and FAA registration numbers, maintenance status from intervals and the inspection due date | No aircraft; registration number missing; maintenance overdue |
| Insurance | Policies in force today with limits, additional-insured status for the client (or "endorsement available on award"), then the uploaded certificates | No policy in force; a policy without a certificate; a policy expiring within 30 days; client not named as additional insured |
| Waivers & authorizations | Current authorizations whose pilot and aircraft lists (when they have them) include proposed crew or aircraft | None cover the proposal; one expiring within 30 days |
| Safety program summary | How the SMS works, limited to what DroneSMS enforces | Never |
| Safety record | Last 12 months of flights, hours, events, near misses, reports, on-time corrective actions, and each active objective judged over its own period | The record cannot be read; no flights in 12 months |

Warnings are advisory and never block saving. The builder is `features/jobs/lib/bid-qualifications.ts` (pure, Node-tested); the loader is `bid-qualifications-data.ts`; the form control is `features/jobs/components/proposal-qualifications.tsx`.

**Certificates of insurance.** Each insurance policy on `/compliance` can carry the carrier-issued certificate (PDF, JPEG, PNG, or WebP, up to 20 MB) in the private `insurance-certificates` bucket at `<organization id>/<policy id>/<file>`. Members of the organization can read them; only an owner, admin, or Safety Manager can upload, and only under a current policy of their organization. `set_insurance_certificate(policy, path, file name, mime type)` attaches a file that has already been uploaded (null path removes it); the replaced or removed file is queued in `storage_cleanup_queue` for deletion after 7 days. Attached files cannot be deleted directly; an upload that failed to attach can be removed by its uploader. When insurance is chosen on a proposal, the certificate of each policy in force is appended after the qualification sections (PDF pages as-is, images as a page); one that cannot be downloaded is listed as "available on request". Covered by `supabase/tests/bid_qualifications_test.sql`.

### Form question review (Phase 4)

The UC gap analysis found that inconsistent questions across forms made safety data hard to combine. DroneSMS forms were reviewed for the same question asked with different answers:

| Question | Forms | Result |
| --- | --- | --- |
| What hazards were involved? | Safety report, safety event | Safety events used only a broad category (Operational, Environmental, Equipment, Personnel, Public). They now also record the safety report hazard categories, so reports and events can be trended together. The broad category is kept for existing records and the Part 107 workflow. |
| Why did it happen? | Safety report investigation, safety event review | Already one contributing-factor list (`valid_contributing_factors`). |
| What changed? | Corrective actions from reports, events, assurance reviews, and audits | One corrective-action type list and one register. |
| Option lists | Every form above, plus audit areas, finding types, meeting types, and objective indicators | `form-vocabulary.test.ts` fails if a form's options differ from the list the database accepts. |

## Dependencies

Declared ranges are in `package.json`; exact versions are locked in `package-lock.json`. At audit time the installed direct tree included React `18.3.1`, React Router `6.30.4`, Supabase JS `2.106.2`, Vite `7.3.5`, TypeScript `5.9.3`, Tailwind `3.4.19`, and ESLint `9.39.4`. Python is not part of the toolchain.

## Fallback and error conventions

- Missing environment values become empty strings; missing Supabase configuration yields a consistent unavailable-client error.
- Auth initialization and events refresh profile/organization state; common failures are normalized for users.
- Nullable database data is converted to stable form defaults and empty-state UI.
- Loaders and mutations set page errors; shared service functions throw to callers.
- Form validation prevents incomplete/inconsistent persistence.
- Signed photo URLs can fall back to public URLs; selected optimistic edits restore prior state on failure.
- Local system hazards cover missing database hazard content and normalize legacy service aliases.
- Missing optional PDF inputs use placeholder/omission rules.

## Verification record

Audit executed on 2026-08-25 with Node.js `24.14.0` and npm `11.9.0`.

| Check | Result | Coverage |
| --- | --- | --- |
| `npm test` | Passed: 17/17 | Hazard rules, environmental rule, JHA attestations, workflow structures, proposal-equipment normalization, and date utilities |
| `npm run build` | Passed with warning | TypeScript build, 119 Vite modules, production assets |
| `npm run lint` | Failed before analysis | ESLint configuration discovery; no source was linted |
| Dependency inspection | Passed | Installed direct tree resolved |
| Migration review | Static only | References and ordered SQL inspected |
| UI/service functions | Compile/static verification | Components and Supabase handlers compile |

No browser/DOM test runner, Supabase emulator configuration, or isolated integration credentials exist here. It would therefore be inaccurate to claim an independent runtime test for every UI handler, Storage call, auth transition, and database function. Each named function was reviewed and compiled; available deterministic tests were executed. Remaining coverage debt is recorded below.

## Planned or incomplete work

- Reports and several account-management cards are placeholders.
- Billing/paywall, admin tools, multiple-company membership, scheduled account activity, advertising concepts, and JSON-first document storage are notes only.
- External smart-site intelligence, server-side PDF rendering, offline sync, and Stripe described in older plans are not present.

## Known errors and limitations

### KE-001: ESLint command is unusable (resolved)

`npm run lint` used to exit with code 1 because ESLint `9.39.4` requires a flat `eslint.config.*` file and the repository had none. `eslint.config.js` now exists, and the 30 findings that were already in the code are recorded as a suppression baseline. See [testing.md](testing.md).

### KE-002: Production JavaScript chunk exceeds Vite's warning threshold

`npm run build` succeeds, but the primary minified JavaScript asset is approximately 765 kB (about 197 kB gzip), exceeding Vite's 500 kB warning threshold. No route-level dynamic import or manual vendor chunking is configured. This is a performance warning, not a build failure.

### KE-003: Full function-level runtime verification is unavailable

Only 17 domain unit tests exist. There is no DOM/browser framework or isolated Supabase environment, so auth, RLS/RPC, Storage, React handlers, and PDF visual output cannot be automatically exercised function by function. Those paths passed compilation and static review only. No tests were fabricated and no production mutations were attempted. Partly addressed: a Vitest and React Testing Library component suite with an in-memory Supabase stand-in now covers Jobs/Proposals navigation, protected-route auth and onboarding rules, and JHA hazard-card behavior (see [testing.md](testing.md)). RLS/RPC, Storage, and PDF output are still not exercised.

### KE-004: Database migrations were not integration-tested

The SQL history was inspected statically, but no disposable Supabase project or local CLI stack was available. Runtime syntax/dependencies, RLS, trigger exceptions, and RPC authorization remain unverified.

### KE-005: Placeholder and planned interfaces are incomplete

Reports and future account cards do not implement their advertised future workflows. Planning documents describe billing, admin, site intelligence, offline behavior, and server-rendered PDFs that are not implemented.
